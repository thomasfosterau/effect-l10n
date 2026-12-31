// Loads the built plugin into a real tsserver, as an editor does: a project
// under `.e2e/` lists it in `tsconfig.json` and has it in `node_modules`.
import * as NodeChildProcessSpawner from "@effect/platform-node-shared/NodeChildProcessSpawner";
import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { assert, describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as String from "effect/String";

const root = new URL("../", import.meta.url).pathname;
const scratch = `${root}.e2e/`;
const plugin = "@thomasfosterau/effect-l10n-language-service";

const platform = NodeChildProcessSpawner.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer)),
);

const Json = Schema.fromJsonString(Schema.Unknown);

const Response = Schema.fromJsonString(
  Schema.Struct({ type: Schema.String, request_seq: Schema.Int, body: Schema.Json }),
);

const tsconfig = {
  compilerOptions: {
    module: "ESNext",
    moduleResolution: "Bundler",
    target: "ES2022",
    strict: true,
    noEmit: true,
    types: [],
    plugins: [{ name: plugin, locales: ["en", "de"] }],
  },
  include: ["*.ts"],
};

const source = `import { Message } from "@thomasfosterau/effect-l10n";

export const broken = Message.make("Hello, {$name");
export const items = Message.make(
  ".input {$count :integer}\\n.match $count\\none {{{$count} item}}\\n* {{{$count} items}}",
);
export const typing = Message.make("{$first} {$");
export const type: number = "mine too";
`;

/** The line and column, from 1, of `text`, moved on by `by`. */
const locate = (text: string, by = 0) => {
  const before = Array.fromIterable(String.linesIterator(source.slice(0, source.indexOf(text))));
  const last = Option.getOrElse(Array.last(before), () => "");
  return { line: before.length, offset: String.length(last) + 1 + by };
};

/** Sends requests to a tsserver with the project open, and collects the responses' bodies. */
const ask = Effect.fn("ask")(function* (
  requests: ReadonlyArray<{ readonly command: string; readonly at?: ReturnType<typeof locate> }>,
) {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  yield* fs.makeDirectory(scratch, { recursive: true });
  const project = yield* fs.makeTempDirectoryScoped({ directory: scratch });
  yield* fs.makeDirectory(`${project}/node_modules/@thomasfosterau`, { recursive: true });
  yield* fs.symlink(root, `${project}/node_modules/${plugin}`);
  yield* fs.writeFileString(`${project}/tsconfig.json`, yield* Schema.encodeEffect(Json)(tsconfig));
  const file = `${project}/app.messages.ts`;
  yield* fs.writeFileString(file, source);

  const lines = yield* Effect.forEach(
    [{ command: "open", at: undefined }, ...requests],
    ({ command, at }, seq) =>
      Schema.encodeEffect(Json)({ seq, type: "request", command, arguments: { file, ...at } }),
    { concurrency: 1 },
  );
  const typescript = yield* fs.realPath(`${root}node_modules/typescript`);
  const handle = yield* spawner.spawn(
    ChildProcess.make(
      process.execPath,
      [`${typescript}/../old/lib/tsserver.js`, "--disableAutomaticTypingAcquisition"],
      {
        cwd: project,
        // It exits when its input ends, before what it wrote is read.
        stdin: Stream.make(`${Array.join(lines, "\n")}\n`).pipe(
          Stream.concat(Stream.never),
          Stream.encodeText,
        ),
      },
    ),
  );
  const responses = yield* handle.stdout.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.map((line) => Schema.decodeOption(Response)(line)),
    Stream.map(Option.toArray),
    Stream.flattenIterable,
    Stream.takeUntil(({ request_seq }) => request_seq === requests.length),
    Stream.runCollect,
  );

  return Array.map(requests, (_, index) =>
    Option.map(
      Array.findFirst(responses, ({ request_seq }) => request_seq === index + 1),
      ({ body }) => body,
    ),
  );
});

const Place = Schema.Struct({ line: Schema.Int, offset: Schema.Int });

const Finding = Schema.Struct({
  start: Place,
  end: Place,
  code: Schema.Int,
  source: Schema.optionalKey(Schema.String),
});

const Hover = Schema.Struct({ displayString: Schema.String, documentation: Schema.String });

const Completions = Schema.Struct({
  entries: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      replacementSpan: Schema.Struct({ start: Place, end: Place }),
    }),
  ),
});

/** What `text` spans, or its first character. */
const marked = (text: string, span = text.slice(0, 1)) => ({
  start: locate(text),
  end: locate(text, String.length(span)),
});

const decode = <S extends Schema.Top>(schema: S, body?: Option.Option<Schema.Json>) =>
  Effect.flatMap(Effect.fromOption(body ?? Option.none()), Schema.decodeUnknownEffect(schema));

describe("the plugin in tsserver", () => {
  it.layer(platform)((scoped) => {
    scoped.effect("marks, previews and completes messages, and leaves the rest to TypeScript", () =>
      Effect.gen(function* () {
        const [diagnostics, hover, completions, elsewhere] = yield* ask([
          { command: "semanticDiagnosticsSync" },
          { command: "quickinfo", at: locate("$count} item}}", 2) },
          { command: "completionInfo", at: locate('{$");', 2) },
          { command: "quickinfo", at: locate("type: number", 1) },
        ]);
        const found = yield* decode(Schema.Array(Finding), diagnostics);
        assert.sameDeepMembers(
          [...found],
          [
            { ...marked('");\nexport const items'), code: 10_646, source: "effect-l10n" },
            { ...marked('");\nexport const type'), code: 10_646, source: "effect-l10n" },
            { ...marked("type: number", "type"), code: 2322 },
          ],
        );
        const { documentation } = yield* decode(Hover, hover);
        assert.strictEqual(
          documentation,
          "```text\nen  one  1 item\nen  *    2 items\nde  one  1 item\nde  *    2 items\n```",
        );
        const { entries } = yield* decode(Completions, completions);
        assert.deepStrictEqual(entries, [
          { name: "$first", replacementSpan: marked('$");\nexport const type') },
        ]);
        assert.strictEqual((yield* decode(Hover, elsewhere)).displayString, "const type: number");
      }),
    );
  });
});
