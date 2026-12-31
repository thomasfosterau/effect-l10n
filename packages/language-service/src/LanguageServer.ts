/**
 * A language server for the MessageFormat 2 text in `Message.make`,
 * `Translation.make` and `Translation.partial`, which an editor runs beside
 * TypeScript's own: errors as you type, a preview on hover, and completion of
 * variables and functions.
 *
 * @since 0.3.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import { completions } from "./internal/completions";
import { messageAt, offsetOf, positionOf, type Embedded } from "./internal/embedded";
import { ExitedEarly } from "./internal/errors";
import { hover } from "./internal/hover";
import { linesOf, offsetAt, placeOf, Position, type Lines } from "./internal/lines";
import { marks } from "./internal/marks";
import { decodeOptions, defaults, type Options } from "./internal/options";
import { Parser } from "./internal/parser";
import { frame, unframe } from "./internal/protocol";
import { services, type Services } from "./internal/services";

const Id = Schema.Union([Schema.Int, Schema.String]);

type Id = typeof Id.Type;

const Identifier = Schema.Struct({ uri: Schema.String });

const At = Schema.Struct({ textDocument: Identifier, position: Position });

/** What the server answers or acts on. */
const Incoming = Schema.Union([
  Schema.Struct({
    method: Schema.Literal("initialize"),
    id: Id,
    params: Schema.Struct({ initializationOptions: Schema.optionalKey(Schema.Json) }),
  }),
  Schema.Struct({ method: Schema.Literal("shutdown"), id: Id }),
  Schema.Struct({ method: Schema.Literal("exit") }),
  Schema.Struct({
    method: Schema.Literal("textDocument/didOpen"),
    params: Schema.Struct({
      textDocument: Schema.Struct({
        uri: Schema.String,
        languageId: Schema.String,
        version: Schema.Int,
        text: Schema.String,
      }),
    }),
  }),
  Schema.Struct({
    method: Schema.Literal("textDocument/didChange"),
    params: Schema.Struct({
      textDocument: Schema.Struct({ uri: Schema.String, version: Schema.Int }),
      // The server asks for the whole text, so each change is all of it.
      contentChanges: Schema.Array(Schema.Struct({ text: Schema.String })),
    }),
  }),
  Schema.Struct({
    method: Schema.Literal("textDocument/didClose"),
    params: Schema.Struct({ textDocument: Identifier }),
  }),
  Schema.Struct({ method: Schema.Literal("textDocument/hover"), id: Id, params: At }),
  Schema.Struct({ method: Schema.Literal("textDocument/completion"), id: Id, params: At }),
]).pipe(Schema.toTaggedUnion("method"));

type Incoming = typeof Incoming.Type;

const decodeIncoming = Schema.decodeOption(Schema.fromJsonString(Incoming));

const decodeRequest = Schema.decodeOption(
  Schema.fromJsonString(Schema.Struct({ id: Id, method: Schema.String })),
);

const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Json));

const capabilities = {
  positionEncoding: "utf-16",
  textDocumentSync: { openClose: true, change: 1 },
  hoverProvider: true,
  completionProvider: { triggerCharacters: ["$", ":"] },
};

const severities = { error: 1, warning: 2 };

const kinds = { function: 3, variable: 6 };

const methodNotFound = -32_601;

/** An open file. */
interface Document {
  readonly fileName: string;
  readonly lines: Lines;
  readonly messages: ReadonlyArray<Embedded>;
}

const extensions: Record.ReadonlyRecord<string, string> = {
  javascript: "js",
  javascriptreact: "jsx",
  typescriptreact: "tsx",
};

/** A name that says which syntax the file is in, which is all the parser takes from it. */
const fileNameOf = (languageId: string): string =>
  `/document.${Option.getOrElse(Record.get(extensions, languageId), () => "ts")}`;

const rangeOf = ({ lines }: Document, start: number, end: number) => ({
  start: placeOf(lines, start),
  end: placeOf(lines, end),
});

const diagnosticsOf = (
  document: Document,
  options: Options,
  functions: Services["registry"]["functions"],
) =>
  Array.map(marks(document.messages, options, functions), (mark) => ({
    range: rangeOf(document, mark.start, mark.end),
    severity: severities[mark.severity],
    code: mark.code,
    source: "effect-l10n",
    message: mark.message,
  }));

/** The message at a place in a document, and the place's offset in the file. */
const locate = (documents: HashMap.HashMap<string, Document>, at: typeof At.Type) =>
  Option.gen(function* () {
    const document = yield* HashMap.get(documents, at.textDocument.uri);
    const position = offsetAt(document.lines, at.position);
    const message = yield* messageAt(document.messages, position);

    return { document, position, message };
  });

type Located = Option.Option.Value<ReturnType<typeof locate>>;

const hoverOf = (
  { document, message }: Located,
  options: Options,
  formatter: Services["formatter"],
): Option.Option<Schema.Json> =>
  Option.map(hover(message, options, formatter), (value) => ({
    contents: { kind: "markdown", value },
    range: rangeOf(document, message.start, message.end),
  }));

const completionsOf = (
  { document, message, position }: Located,
  options: Options,
  functions: Services["registry"]["functions"],
): Option.Option<Schema.Json> =>
  Option.map(
    completions(message.text, offsetOf(message, position), {
      params: message.params,
      functions,
      custom: options.functions,
    }),
    ({ start, entries }) => {
      const range = rangeOf(document, positionOf(message, start), position);
      return Array.map(entries, ({ kind, name }) => ({
        label: name,
        kind: kinds[kind],
        textEdit: { range, newText: name },
      }));
    },
  );

/**
 * Serves one editor over standard input and output until it says to exit, or
 * its input ends.
 *
 * @category running
 * @since 0.3.0
 */
export const run = Effect.fn("LanguageServer.run")(function* () {
  const stdio = yield* Stdio.Stdio;
  const parser = yield* Parser;
  const { formatter, registry } = yield* services;
  const options = yield* Ref.make(defaults);
  const documents = yield* Ref.make(HashMap.empty<string, Document>());
  const stopping = yield* Ref.make(false);

  const send = Effect.fnUntraced(function* (message: Record.ReadonlyRecord<string, Schema.Json>) {
    const body = yield* encode({ jsonrpc: "2.0", ...message });
    yield* Stream.run(Stream.make(frame(body)), stdio.stdout({ endOnDone: false }));
  });

  const reply = (id: Id, result: Option.Option<Schema.Json>) =>
    send({ id, result: Option.getOrNull(result) });

  const publish = (
    uri: string,
    diagnostics: Schema.Json,
    version: Record.ReadonlyRecord<string, number>,
  ) =>
    send({
      method: "textDocument/publishDiagnostics",
      params: { uri, diagnostics, ...version },
    });

  const read = Effect.fnUntraced(function* (
    { uri, version }: { readonly uri: string; readonly version: number },
    fileName: string,
    text: string,
  ) {
    const messages = yield* parser.messages(fileName, text);
    const document = { fileName, lines: linesOf(text), messages };
    yield* Ref.update(documents, HashMap.set(uri, document));
    yield* publish(uri, diagnosticsOf(document, yield* Ref.get(options), registry.functions), {
      version,
    });
  });

  const answer = Effect.fnUntraced(function* (
    id: Id,
    at: typeof At.Type,
    result: (located: Located, options: Options) => Option.Option<Schema.Json>,
  ) {
    const located = locate(yield* Ref.get(documents), at);
    const current = yield* Ref.get(options);
    yield* reply(
      id,
      Option.flatMap(located, (found) => result(found, current)),
    );
  });

  const configure = (given: Schema.Json) =>
    Option.match(decodeOptions(given), {
      onNone: () => Effect.logWarning("effect-l10n: the server's options are not valid"),
      onSome: (decoded) => Ref.set(options, decoded),
    });

  const handle = Incoming.match({
    initialize: ({ id, params }) =>
      Effect.andThen(
        configure(params.initializationOptions ?? {}),
        reply(id, Option.some({ capabilities, serverInfo: { name: "effect-l10n" } })),
      ),
    shutdown: ({ id }) => Effect.andThen(Ref.set(stopping, true), reply(id, Option.none())),
    exit: () =>
      Effect.flatMap(Ref.get(stopping), (asked) =>
        asked ? Effect.void : Effect.fail(new ExitedEarly()),
      ),
    "textDocument/didOpen": ({ params: { textDocument } }) =>
      read(textDocument, fileNameOf(textDocument.languageId), textDocument.text),
    "textDocument/didChange": ({ params: { textDocument, contentChanges } }) =>
      Effect.flatMap(Ref.get(documents), (open) =>
        Option.match(
          Option.all([HashMap.get(open, textDocument.uri), Array.last(contentChanges)]),
          {
            onNone: () => Effect.void,
            onSome: ([{ fileName }, { text }]) => read(textDocument, fileName, text),
          },
        ),
      ),
    "textDocument/didClose": ({ params: { textDocument } }) =>
      Effect.andThen(
        Ref.update(documents, HashMap.remove(textDocument.uri)),
        publish(textDocument.uri, [], {}),
      ),
    "textDocument/hover": ({ id, params }) =>
      answer(id, params, (located, current) => hoverOf(located, current, formatter)),
    "textDocument/completion": ({ id, params }) =>
      answer(id, params, (located, current) => completionsOf(located, current, registry.functions)),
  });

  /** Answers a request it doesn't know, which the protocol requires, and ignores the rest. */
  const refuse = (body: string) =>
    Option.match(decodeRequest(body), {
      onNone: () => Effect.void,
      onSome: ({ id, method }) =>
        send({ id, error: { code: methodNotFound, message: `Not supported: ${method}` } }),
    });

  yield* stdio.stdin.pipe(
    unframe,
    Stream.runForEachWhile((body) =>
      Option.match(decodeIncoming(body), {
        onNone: () => Effect.as(refuse(body), true),
        onSome: (message) => Effect.as(handle(message), message.method !== "exit"),
      }),
    ),
  );
});
