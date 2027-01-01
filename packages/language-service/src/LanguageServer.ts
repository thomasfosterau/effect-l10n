/**
 * A language server for the MessageFormat 2 text in `Message.make`,
 * `Translation.make` and `Translation.partial`, which an editor runs beside
 * TypeScript's own: errors as you type, a preview on hover, completion of
 * variables and functions, and which translations each message has.
 *
 * @since 0.3.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import { completions } from "./internal/completions";
import { messageAt, offsetOf, positionOf, type Embedded } from "./internal/embedded";
import { ExitedEarly } from "./internal/errors";
import { hint } from "./internal/hints";
import { hover } from "./internal/hover";
import { linesOf, offsetAt, placeOf, Position, type Lines } from "./internal/lines";
import { marks } from "./internal/marks";
import { decodeOptions, defaults, settingsOf, type Settings } from "./internal/options";
import { Parser } from "./internal/parser";
import { frame, unframe } from "./internal/protocol";
import type { Report } from "./internal/report";
import { services, type Services } from "./internal/services";
import * as Statuses from "./internal/statuses";

const Id = Schema.Union([Schema.Int, Schema.String]);

type Id = typeof Id.Type;

const Identifier = Schema.Struct({ uri: Schema.String });

const At = Schema.Struct({ textDocument: Identifier, position: Position });

/** What the editor can do that the server makes use of. */
const Workspace = Schema.Struct({
  inlayHint: Schema.optionalKey(
    Schema.Struct({ refreshSupport: Schema.optionalKey(Schema.Boolean) }),
  ),
  didChangeWatchedFiles: Schema.optionalKey(
    Schema.Struct({ dynamicRegistration: Schema.optionalKey(Schema.Boolean) }),
  ),
});

/** What the server answers or acts on. */
const Incoming = Schema.Union([
  Schema.Struct({
    method: Schema.Literal("initialize"),
    id: Id,
    params: Schema.Struct({
      rootUri: Schema.optionalKey(Schema.NullOr(Schema.String)),
      capabilities: Schema.Struct({
        workspace: Workspace.pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
      }).pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
      initializationOptions: Schema.Json.pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
    }),
  }),
  Schema.Struct({ method: Schema.Literal("initialized") }),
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
  Schema.Struct({
    method: Schema.Literal("textDocument/didSave"),
    params: Schema.Struct({ textDocument: Identifier }),
  }),
  Schema.Struct({
    method: Schema.Literal("workspace/didChangeWatchedFiles"),
    params: Schema.Struct({ changes: Schema.Array(Identifier) }),
  }),
  Schema.Struct({
    method: Schema.Literal("textDocument/inlayHint"),
    id: Id,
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
  textDocumentSync: { openClose: true, change: 1, save: true },
  hoverProvider: true,
  inlayHintProvider: true,
  completionProvider: { triggerCharacters: ["$", ":"] },
};

const severities = { error: 1, warning: 2 };

const kinds = { function: 3, variable: 6 };

/** Asks the editor to say when a file the project may be made of changes, however it does. */
const watch = {
  method: "client/registerCapability",
  params: {
    registrations: [
      {
        id: "sources",
        method: "workspace/didChangeWatchedFiles",
        registerOptions: {
          watchers: [{ globPattern: "**/*.{json,ts,mts,cts,tsx,js,mjs,cjs,jsx}" }],
        },
      },
    ],
  },
};

const methodNotFound = -32_601;

/** An open file. */
interface Document {
  readonly version: number;
  readonly fileName: string;
  readonly lines: Lines;
  readonly messages: ReadonlyArray<Embedded>;
  /** Its place in a project, when the server may run projects. */
  readonly member: Option.Option<Statuses.Member>;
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
  settings: Settings,
  functions: Services["registry"]["functions"],
) =>
  Array.map(marks(document.messages, settings, functions), (mark) => ({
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
  settings: Settings,
  formatter: Services["formatter"],
): Option.Option<Schema.Json> =>
  Option.map(hover(message, settings, formatter), (value) => ({
    contents: { kind: "markdown", value },
    range: rangeOf(document, message.start, message.end),
  }));

const completionsOf = (
  { document, message, position }: Located,
  settings: Settings,
  functions: Services["registry"]["functions"],
): Option.Option<Schema.Json> =>
  Option.map(
    completions(message.text, offsetOf(message, position), {
      params: message.params,
      functions,
      custom: settings.functions,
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

/** The status of each source message, after its text. */
const hintsOf = (document: Document, file: string, report: Report): Schema.Json =>
  Array.getSomes(
    Array.map(document.messages, (message) =>
      Option.map(
        Option.filter(Statuses.statusesOf(report, file, message.text), () =>
          Option.isNone(message.locale),
        ),
        (statuses) => ({
          position: placeOf(document.lines, message.end + 1),
          paddingLeft: true,
          ...hint(statuses),
        }),
      ),
    ),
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
  const path = yield* Path.Path;
  const root = yield* Ref.make(Option.none<string>());
  const client = yield* Ref.make<typeof Workspace.Type>({});
  const stopping = yield* Ref.make(false);

  const send = Effect.fnUntraced(function* (message: Record.ReadonlyRecord<string, Schema.Json>) {
    const body = yield* encode({ jsonrpc: "2.0", ...message });
    yield* Stream.run(Stream.make(frame(body)), stdio.stdout({ endOnDone: false }));
  });

  /** The path of a file on disk, which not every open document is. */
  const pathOf = (uri: string) =>
    Effect.fromOption(Option.liftThrowable(() => new URL(uri))()).pipe(
      Effect.flatMap((url) => path.fromFileUrl(url)),
      Effect.option,
    );

  const publish = (
    uri: string,
    diagnostics: Schema.Json,
    version: Record.ReadonlyRecord<string, number>,
  ) =>
    send({
      method: "textDocument/publishDiagnostics",
      params: { uri, diagnostics, ...version },
    });

  const refreshHints = Effect.flatMap(Ref.get(client), ({ inlayHint }) =>
    inlayHint?.refreshSupport === true
      ? send({ id: "refresh", method: "workspace/inlayHint/refresh" })
      : Effect.void,
  );

  /** Publishes what is wrong with a document's messages. */
  const mark = Effect.fnUntraced(function* (
    uri: string,
    document: Document,
    report: Option.Option<Report>,
  ) {
    const settings = settingsOf(yield* Ref.get(options), report);
    yield* publish(uri, diagnosticsOf(document, settings, registry.functions), {
      version: document.version,
    });
  });

  const statuses = yield* Statuses.make((directory, report) =>
    Effect.gen(function* () {
      const members = HashMap.filter(yield* Ref.get(documents), ({ member }) =>
        Option.exists(member, (each) => each.directory === directory),
      );
      yield* Effect.forEach(
        HashMap.entries(members),
        ([uri, document]) => mark(uri, document, Option.some(report)),
        {
          concurrency: 1,
          discard: true,
        },
      );
      yield* refreshHints;
    }).pipe(Effect.ignore),
  );

  const reportOf = ({ member }: Document) =>
    Option.match(member, {
      onNone: () => Effect.succeedNone,
      onSome: ({ directory }) => statuses.report(directory),
    });

  const settingsFor = Effect.fnUntraced(function* (document: Document) {
    return settingsOf(yield* Ref.get(options), yield* reportOf(document));
  });

  /** The file's project, if the editor lets the server run it and the file has messages. */
  const memberOf = Effect.fnUntraced(function* (uri: string, messages: ReadonlyArray<Embedded>) {
    const { runConfig } = yield* Ref.get(options);
    if (!runConfig || Array.isReadonlyArrayEmpty(messages)) return Option.none();
    const both = Option.all([yield* pathOf(uri), yield* Ref.get(root)]);

    return yield* Option.match(both, {
      onNone: () => Effect.succeedNone,
      onSome: ([file, top]) => statuses.open(file, top),
    });
  });

  const changed = Effect.fnUntraced(function* (uris: ReadonlyArray<string>) {
    const files = yield* Effect.forEach(uris, pathOf, { concurrency: 1 });
    yield* statuses.changed(Array.getSomes(files));
  });

  const reply = (id: Id, result: Option.Option<Schema.Json>) =>
    send({ id, result: Option.getOrNull(result) });

  const read = Effect.fnUntraced(function* (
    { uri, version }: { readonly uri: string; readonly version: number },
    fileName: string,
    text: string,
    known: Option.Option<Statuses.Member>,
  ) {
    const messages = yield* parser.messages(fileName, text);
    const member = Option.isSome(known) ? known : yield* memberOf(uri, messages);
    const document = {
      fileName,
      lines: linesOf(text),
      messages,
      member,
      version,
    };
    yield* Ref.update(documents, HashMap.set(uri, document));
    yield* mark(uri, document, yield* reportOf(document));
  });

  const answer = Effect.fnUntraced(function* (
    id: Id,
    at: typeof At.Type,
    result: (located: Located, settings: Settings) => Option.Option<Schema.Json>,
  ) {
    const located = locate(yield* Ref.get(documents), at);
    const answered = yield* Option.match(located, {
      onNone: () => Effect.succeedNone,
      onSome: (found) =>
        Effect.map(settingsFor(found.document), (settings) => result(found, settings)),
    });
    yield* reply(id, answered);
  });

  const configure = (given: Schema.Json) =>
    Option.match(decodeOptions(given), {
      onNone: () => Effect.logWarning("effect-l10n: the server's options are not valid"),
      onSome: (decoded) => Ref.set(options, decoded),
    });

  const handle = Incoming.match({
    initialize: ({ id, params }) =>
      Effect.gen(function* () {
        yield* configure(params.initializationOptions);
        yield* Ref.set(client, params.capabilities.workspace);
        yield* Ref.set(root, yield* pathOf(params.rootUri ?? ""));
        yield* reply(id, Option.some({ capabilities, serverInfo: { name: "effect-l10n" } }));
      }),
    initialized: () =>
      Effect.gen(function* () {
        const { runConfig } = yield* Ref.get(options);
        const { didChangeWatchedFiles } = yield* Ref.get(client);
        if (runConfig && didChangeWatchedFiles?.dynamicRegistration === true) {
          yield* send({ id: "watch", ...watch });
        }
      }),
    shutdown: ({ id }) => Effect.andThen(Ref.set(stopping, true), reply(id, Option.none())),
    exit: () =>
      Effect.flatMap(Ref.get(stopping), (asked) =>
        asked ? Effect.void : Effect.fail(new ExitedEarly()),
      ),
    "textDocument/didOpen": ({ params: { textDocument } }) =>
      read(textDocument, fileNameOf(textDocument.languageId), textDocument.text, Option.none()),
    "textDocument/didChange": ({ params: { textDocument, contentChanges } }) =>
      Effect.flatMap(Ref.get(documents), (open) =>
        Option.match(
          Option.all([HashMap.get(open, textDocument.uri), Array.last(contentChanges)]),
          {
            onNone: () => Effect.void,
            onSome: ([{ fileName, member }, { text }]) =>
              read(textDocument, fileName, text, member),
          },
        ),
      ),
    "textDocument/didClose": ({ params: { textDocument } }) =>
      Effect.andThen(
        Ref.update(documents, HashMap.remove(textDocument.uri)),
        publish(textDocument.uri, [], {}),
      ),
    "textDocument/didSave": ({ params: { textDocument } }) => changed([textDocument.uri]),
    "workspace/didChangeWatchedFiles": ({ params: { changes } }) =>
      changed(Array.map(changes, ({ uri }) => uri)),
    "textDocument/inlayHint": ({ id, params: { textDocument } }) =>
      Effect.gen(function* () {
        const document = HashMap.get(yield* Ref.get(documents), textDocument.uri);
        const report = yield* Option.match(document, {
          onNone: () => Effect.succeedNone,
          onSome: reportOf,
        });
        const hints = Option.gen(function* () {
          const open = yield* document;
          const { file } = yield* open.member;

          return hintsOf(open, file, yield* report);
        });
        yield* reply(id, hints);
      }),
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
}, Effect.scoped);
