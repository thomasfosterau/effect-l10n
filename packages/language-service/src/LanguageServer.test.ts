// Runs the built server as an editor does, over standard input and output,
// against the real TypeScript 7 it parses with.
import * as NodeChildProcessSpawner from "@effect/platform-node-shared/NodeChildProcessSpawner";
import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { assert, describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { linesOf, placeOf } from "./internal/lines";
import { frame, unframe } from "./internal/protocol";

const bin = new URL("../dist/bin.js", import.meta.url).pathname;

const platform = NodeChildProcessSpawner.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer)),
);

const Json = Schema.fromJsonString(Schema.Json);

/** Sends messages to a server, and collects its output and exit code. */
const converse = Effect.fn("converse")(function* (messages: ReadonlyArray<Schema.Json>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const bodies = yield* Effect.forEach(messages, (message) => Schema.encodeEffect(Json)(message), {
    concurrency: 1,
  });
  const handle = yield* spawner.spawn(
    ChildProcess.make(process.execPath, [bin, "--stdio"], {
      // An editor keeps the server's input open, so it has to exit by itself.
      stdin: Stream.fromIterable(Array.map(bodies, frame)).pipe(
        Stream.concat(Stream.never),
        Stream.encodeText,
      ),
    }),
  );
  const sent = yield* handle.stdout.pipe(
    unframe,
    Stream.mapEffect((body) => Schema.decodeEffect(Json)(body)),
    Stream.runCollect,
  );

  return { sent, code: yield* handle.exitCode };
}, Effect.scoped);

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

    scoped.effect("fails when told to exit without shutting down", () =>
      Effect.gen(function* () {
        const { sent, code } = yield* converse([exit]);
        assert.deepStrictEqual(sent, []);
        assert.strictEqual(code, 1);
      }),
    );
  });
});
