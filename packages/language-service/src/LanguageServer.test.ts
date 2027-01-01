// Runs the built server as an editor does, over standard input and output,
// against the real TypeScript 7 it parses with.
import * as NodeChildProcessSpawner from "@effect/platform-node-shared/NodeChildProcessSpawner";
import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Queue from "effect/Queue";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { linesOf, placeOf } from "./internal/lines";
import { frame, unframe } from "./internal/protocol";

const bin = new URL("../dist/bin.js", import.meta.url).pathname;

const platform = NodeChildProcessSpawner.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer)),
);

const Json = Schema.fromJsonString(Schema.Json);

/** Runs a server on the bodies in `input`, and gives its process and what it sends. */
const serve = Effect.fnUntraced(function* (input: Stream.Stream<Schema.Json>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const handle = yield* spawner.spawn(
    ChildProcess.make(process.execPath, [bin, "--stdio"], {
      // An editor keeps the server's input open, so it has to exit by itself.
      stdin: input.pipe(
        Stream.mapEffect((message) => Effect.orDie(Schema.encodeEffect(Json)(message))),
        Stream.map(frame),
        Stream.concat(Stream.never),
        Stream.encodeText,
      ),
    }),
  );
  const sent = handle.stdout.pipe(
    unframe,
    Stream.mapEffect((body) => Schema.decodeEffect(Json)(body)),
  );

  return { handle, sent };
});

/** Sends messages to a server, and collects its output and exit code. */
const converse = Effect.fn("converse")(function* (messages: ReadonlyArray<Schema.Json>) {
  const { handle, sent } = yield* serve(Stream.fromIterable(messages));

  return { sent: yield* Stream.runCollect(sent), code: yield* handle.exitCode };
}, Effect.scoped);

/** A project whose only catalog has two messages with the same text, which call its own function. */
const files = {
  "effect-l10n.config.ts": `import { defineConfig } from "@thomasfosterau/effect-l10n/Config";
import * as MessageFunction from "@thomasfosterau/effect-l10n/messageformat/MessageFunction";
import * as Schema from "effect/Schema";
console.log("loading");
export default defineConfig({
  sourceLocale: "en",
  locales: ["en", "de", "fr"],
  catalogs: ["src/*.messages.ts"],
  functions: [
    MessageFunction.make({ name: "shout", operand: Schema.String, options: {}, resolve: () => {} }),
  ],
  targets: [],
});`,
  "src/app.messages.ts": `import { Catalog, Message } from "@thomasfosterau/effect-l10n";
export default Catalog.make({
  hello: Message.make("Hello"),
  open: Message.make("Open {$what :shout}"),
  state: { open: Message.make("Open {$what :shout}") },
});`,
  "translations/de.json": `{ "locale": "de", "messages": { "hello": "Hallo", "open": "{$what :shout} öffnen" } }`,
};

const hello = { locale: "fr", messages: { hello: "Bonjour" } };

/** Writes the project to a temporary directory that can import the package. */
const project = Effect.fnUntraced(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fs.makeTempDirectoryScoped();
  yield* fs.symlink(
    new URL("../node_modules", import.meta.url).pathname,
    path.join(directory, "node_modules"),
  );
  yield* Effect.forEach(
    Record.toEntries(files),
    ([name, text]) =>
      Effect.andThen(
        fs.makeDirectory(path.dirname(path.join(directory, name)), { recursive: true }),
        fs.writeFileString(path.join(directory, name), text),
      ),
    { concurrency: 1 },
  );

  return directory;
});

const uri = "untitled:app.messages.tsx";

const source = `import { Message } from "@thomasfosterau/effect-l10n";

export const view = <p>{"😀"}</p>;
export const broken = Message.make("Hello, {$name");
export const items = Message.make(
  ".input {$count :integer}\\n.match $count\\none {{{$count} item}}\\n* {{{$count} items}}",
);
export const typing = Message.make("{$first} {$");
`;

/** Where `text` is in the source, moved on by `by`. */
const at = (text: string, by = 0) => placeOf(linesOf(source), source.indexOf(text) + by);

const initialize = {
  jsonrpc: "2.0",
  id: 0,
  method: "initialize",
  params: { processId: null, initializationOptions: { locales: ["en", "de"] } },
};
const open = {
  jsonrpc: "2.0",
  method: "textDocument/didOpen",
  params: { textDocument: { uri, languageId: "typescriptreact", version: 1, text: source } },
};
const change = (version: number, text: string) => ({
  jsonrpc: "2.0",
  method: "textDocument/didChange",
  params: { textDocument: { uri, version }, contentChanges: [{ text }] },
});
const ask = (id: number, method: string, position: ReturnType<typeof at>) => ({
  jsonrpc: "2.0",
  id,
  method: `textDocument/${method}`,
  params: { textDocument: { uri }, position },
});
const close = {
  jsonrpc: "2.0",
  method: "textDocument/didClose",
  params: { textDocument: { uri } },
};
const shutdown = { jsonrpc: "2.0", id: "last", method: "shutdown" };
const exit = { jsonrpc: "2.0", method: "exit" };

const published = (diagnostics: Schema.Json, version?: number) => ({
  jsonrpc: "2.0",
  method: "textDocument/publishDiagnostics",
  params: version === undefined ? { uri, diagnostics } : { uri, diagnostics, version },
});
const answered = (id: number | string, result: Schema.Json) => ({ jsonrpc: "2.0", id, result });

const Marked = Schema.Struct({
  params: Schema.Struct({
    diagnostics: Schema.Array(
      Schema.Struct({ range: Schema.Json, severity: Schema.Int, source: Schema.String }),
    ),
  }),
});

const Hovered = Schema.Struct({
  result: Schema.Struct({ contents: Schema.Struct({ value: Schema.String }) }),
});

const mark = (offset: number) => ({
  range: { start: placeOf(linesOf(source), offset), end: placeOf(linesOf(source), offset + 1) },
  severity: 1,
  source: "effect-l10n",
});

describe("the language server", () => {
  it.layer(platform)((scoped) => {
    scoped.effect("marks, previews and completes the messages in unsaved text", () =>
      Effect.gen(function* () {
        const inItems = "$count} item}}";
        const { sent, code } = yield* converse([
          initialize,
          { jsonrpc: "2.0", method: "initialized", params: {} },
          open,
          ask(1, "hover", at(inItems, 2)),
          ask(2, "hover", at("export const view")),
          ask(3, "completion", at('{$");', 2)),
          { jsonrpc: "2.0", id: 4, method: "textDocument/definition", params: {} },
          change(2, source.replace("{$name", "{$name}").replace('{$");', '{$first}");')),
          close,
          shutdown,
          exit,
        ]);
        const [, marks, ...rest] = sent;
        const { params } = yield* Schema.decodeUnknownEffect(Marked)(marks);
        assert.deepStrictEqual(params.diagnostics, [
          mark(source.indexOf('");\nexport const items')),
          mark(source.lastIndexOf('");')),
        ]);
        const literal = source.indexOf('".input') + 1;
        assert.deepStrictEqual(rest, [
          answered(1, {
            contents: {
              kind: "markdown",
              value:
                "```text\nen  one  1 item\nen  *    2 items\nde  one  1 item\nde  *    2 items\n```",
            },
            range: {
              start: placeOf(linesOf(source), literal),
              end: placeOf(linesOf(source), source.indexOf('",\n);')),
            },
          }),
          answered(2, null),
          answered(3, [
            {
              label: "$first",
              kind: 6,
              textEdit: { range: { start: at('$");'), end: at('$");', 1) }, newText: "$first" },
            },
          ]),
          {
            jsonrpc: "2.0",
            id: 4,
            error: { code: -32_601, message: "Not supported: textDocument/definition" },
          },
          published([], 2),
          published([]),
          answered("last", null),
        ]);
        assert.strictEqual(code, 0);
      }),
    );

    scoped.effect("follows the project's config and translations as they change", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const directory = yield* project();
        const catalog = `file://${directory}/src/app.messages.ts`;
        const input = yield* Queue.unbounded<Schema.Json>();
        const { sent } = yield* serve(Stream.fromQueue(input));
        const pull = yield* Stream.toQueue(sent, { capacity: "unbounded" });
        const sends = (method: string) =>
          Queue.take(pull).pipe(
            Effect.flatMap(Schema.decodeUnknownEffect(Schema.Struct({ method: Schema.String }))),
            Effect.map((message) => assert.strictEqual(message.method, method)),
          );
        const marked = Effect.fnUntraced(function* (count: number) {
          const { params } = yield* Schema.decodeUnknownEffect(Marked)(yield* Queue.take(pull));
          assert.lengthOf(params.diagnostics, count);
        });
        const hints = Effect.fnUntraced(function* (id: number) {
          yield* Queue.offer(input, {
            jsonrpc: "2.0",
            id,
            method: "textDocument/inlayHint",
            params: { textDocument: { uri: catalog }, range: {} },
          });

          return yield* Queue.take(pull);
        });
        const shown = (id: number, label: string, rows: string) =>
          answered(id, [
            {
              position: placeOf(
                linesOf(files["src/app.messages.ts"]),
                files["src/app.messages.ts"].indexOf('"Hello"') + 7,
              ),
              paddingLeft: true,
              label,
              tooltip: { kind: "markdown", value: `\`\`\`text\n${rows}\n\`\`\`` },
            },
          ]);

        yield* Queue.offerAll(input, [
          {
            ...initialize,
            params: {
              processId: null,
              rootUri: `file://${directory}`,
              capabilities: {
                workspace: {
                  inlayHint: { refreshSupport: true },
                  didChangeWatchedFiles: { dynamicRegistration: true },
                },
              },
              initializationOptions: { runConfig: true },
            },
          },
          { jsonrpc: "2.0", method: "initialized", params: {} },
          {
            jsonrpc: "2.0",
            method: "textDocument/didOpen",
            params: {
              textDocument: {
                uri: catalog,
                languageId: "typescript",
                version: 1,
                text: files["src/app.messages.ts"],
              },
            },
          },
        ]);
        yield* Queue.take(pull);
        yield* sends("client/registerCapability");
        // Until the config has run, its function isn't known.
        yield* marked(2);
        yield* marked(0);
        yield* sends("workspace/inlayHint/refresh");
        // The two messages that open something differ, so neither has a hint.
        assert.deepStrictEqual(
          yield* hints(1),
          shown(1, "1/2 translated", "de  translated\nfr  missing"),
        );

        yield* Queue.offer(input, {
          ...ask(3, "hover", { line: 2, character: 24 }),
          params: { textDocument: { uri: catalog }, position: { line: 2, character: 24 } },
        });
        const { result } = yield* Schema.decodeUnknownEffect(Hovered)(yield* Queue.take(pull));
        assert.strictEqual(result.contents.value, "```text\nen  Hello\nde  Hello\nfr  Hello\n```");

        const french = `${directory}/translations/fr.json`;
        yield* fs.writeFileString(french, yield* Schema.encodeEffect(Json)(hello));
        yield* Queue.offer(input, {
          jsonrpc: "2.0",
          method: "workspace/didChangeWatchedFiles",
          params: { changes: [{ uri: `file://${french}`, type: 1 }] },
        });
        yield* marked(0);
        yield* sends("workspace/inlayHint/refresh");
        assert.deepStrictEqual(
          yield* hints(2),
          shown(2, "2/2 translated", "de  translated\nfr  translated"),
        );
      }),
    );

    scoped.effect("doesn't run a project unless the editor says it may", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const directory = yield* project();
        const catalog = `file://${directory}/src/app.messages.ts`;
        const proof = `${directory}/ran`;
        yield* fs.writeFileString(
          `${directory}/effect-l10n.config.ts`,
          `import { writeFileSync } from "node:fs"; writeFileSync("ran", "");`,
        );
        const { sent } = yield* converse([
          { ...initialize, params: { processId: null, rootUri: `file://${directory}` } },
          {
            ...open,
            params: {
              textDocument: {
                uri: catalog,
                languageId: "typescript",
                version: 1,
                text: files["src/app.messages.ts"],
              },
            },
          },
          ask(1, "inlayHint", at("")),
          shutdown,
          exit,
        ]);
        assert.deepStrictEqual(sent.slice(2), [answered(1, null), answered("last", null)]);
        assert.isFalse(yield* fs.exists(proof));
      }),
    );

    scoped.effect("fails when told to exit without shutting down", () =>
      Effect.gen(function* () {
        const { sent, code } = yield* converse([exit]);
        assert.deepStrictEqual(sent, []);
        assert.strictEqual(code, 1);
      }),
    );
  });
});
