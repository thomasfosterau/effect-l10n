import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { expectGoldenTree } from "@thomasfosterau/effect-l10n-testing";
import { assert, describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Order from "effect/Order";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as PlatformError from "effect/PlatformError";
import * as Queue from "effect/Queue";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { defineTarget, type Input, ProjectConfig } from "../Config";
import { ModuleLoader } from "../ModuleLoader";
import { hashSource } from "../Translation";
import { type BuildResult, Compiler } from "./Compiler";
import { debug } from "./Debug";
import type { Capabilities } from "./Lowering";
import * as Plan from "./Plan";
import { make, TargetError } from "./Target";

const fixture = new URL("__fixtures__/app/", import.meta.url).pathname;

const capabilities: Capabilities = {
  selectors: "plural",
  maxSelectors: 1,
  hasExactKeys: false,
  functions: ["integer", "string"],
  markup: "strip",
  hasAccessors: true,
};

/** One file per message and locale: the locale its text comes from. */
const perMessage = make({
  name: "per-message",
  options: Schema.Struct({}),
  capabilities,
  emit: (project) =>
    Effect.succeed(
      Record.fromEntries(
        Array.flatMap(project.messages, (message) =>
          Array.map(Record.values(message.locales), (value): readonly [string, string] => [
            `${value.locale}/${message.id}.txt`,
            `${value.from} ${Plan.leaves(value.plan).length}\n`,
          ]),
        ),
      ),
    ),
});

/** One file, of the served regional variants. */
const varied = make({
  name: "varied",
  options: Schema.Struct({}),
  capabilities,
  emit: (project) => Effect.succeed({ "variants.json": json(project.variants) }),
});

/** One file, naming the project's time zone. */
const zoned = make({
  name: "zoned",
  options: Schema.Struct({}),
  capabilities,
  emit: (project) => Effect.succeed({ "zone.txt": project.timeZone ?? "none" }),
});

const failing = make({
  name: "failing",
  options: Schema.Struct({}),
  capabilities,
  emit: () => Effect.fail(new TargetError({ target: "failing", details: "nothing to emit" })),
});

/** Reports every Arabic message it lowers, as a target with its own limits would. */
const picky = make({
  name: "picky",
  options: Schema.Struct({}),
  capabilities,
  emit: () => Effect.succeed({}),
  check: (message) =>
    Array.filterMap(Record.keys(message.locales), (locale) =>
      locale === "ar"
        ? Result.succeed({ locale, feature: `Arabic ${message.id}` })
        : Result.failVoid,
    ),
});

const platform = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);

const json = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/** A compiler for `root` with `config`, built in the test's scope. */
const compilerFor = (root: string, config: Input<string, string>, fsLayer = platform) =>
  Layer.build(
    Compiler.layer({ root }).pipe(
      Layer.provide(
        Layer.mergeAll(ProjectConfig.layerTest(config), ModuleLoader.layer).pipe(
          Layer.provideMerge(fsLayer),
        ),
      ),
    ),
  ).pipe(Effect.map(Context.get(Compiler)));

const withWatch = (watch: FileSystem.FileSystem["watch"]) =>
  Layer.effect(
    FileSystem.FileSystem,
    Effect.map(Effect.service(FileSystem.FileSystem), (real) => ({ ...real, watch })),
  ).pipe(Layer.provide(NodeFileSystem.layer), Layer.merge(NodePath.layer));

const buildWith = (root: string, config: Input<string, string>) =>
  Effect.flatMap(compilerFor(root, config), (compiler) => compiler.build);

const targetNamed = (result: BuildResult, name: string) =>
  Effect.fromOption(Array.findFirst(result.targets, (target) => target.target === name));

const baseConfig = (outDir: string): Input<string> => ({
  sourceLocale: "en",
  locales: ["en", "de", "ar"],
  catalogs: ["src/**/*.messages.ts"],
  outDir,
  targets: [debug({}), perMessage({})],
});

/** A copy of the fixture in a temporary directory, its imports made absolute. */
const copyFixture = Effect.fn("copyFixture")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped();
  const message = new URL("../Message.ts", import.meta.url).pathname;
  yield* fs.makeDirectory(path.join(root, "src"));
  yield* fs.makeDirectory(path.join(root, "translations"));
  yield* Effect.forEach(
    ["src/app.messages.ts", "translations/de.json"],
    (file) =>
      fs
        .readFileString(path.join(fixture, file))
        .pipe(
          Effect.flatMap((text) =>
            fs.writeFileString(path.join(root, file), text.replace("../../../../Message", message)),
          ),
        ),
    { concurrency: 1, discard: true },
  );

  return root;
});

const offerAll = (queue: Queue.Queue<FileSystem.WatchEvent>, paths: ReadonlyArray<string>) =>
  Effect.forEach(paths, (path) => Queue.offer(queue, { _tag: "Update", path }), {
    concurrency: 1,
    discard: true,
  });

const drain = <A, E>(queue: Queue.Dequeue<A, E>, rounds = 100): Effect.Effect<void> =>
  Effect.yieldNow.pipe(
    Effect.andThen(Queue.size(queue)),
    Effect.flatMap((size) =>
      size === 0
        ? Effect.yieldNow
        : rounds === 0
          ? Effect.die("watch event queue did not drain")
          : drain(queue, rounds - 1),
    ),
  );

describe("Compiler", () => {
  it.layer(platform)((scoped) => {
    scoped.effect("compiles the fixture with the debug target", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const out = yield* fs.makeTempDirectoryScoped();
        const compiler = yield* compilerFor(fixture, { ...baseConfig(out), targets: [debug({})] });
        const result = yield* compiler.build;
        const target = yield* targetNamed(result, "debug");
        const located = yield* compiler.locate(result);
        assert.deepStrictEqual(
          Array.map(
            Array.filter(located, (left) => left.diagnostic.code === "syntax-error"),
            (left) => [left.diagnostic.file, left.start?.line, left.start?.column],
          ),
          [["src/app.messages.ts", 17, 29]],
        );
        const golden = yield* path.fromFileUrl(new URL("__golden__/debug", import.meta.url));
        yield* expectGoldenTree(target.files, golden);
      }),
    );

    scoped.effect("gives each target the config's time zone", () =>
      Effect.gen(function* () {
        const root = yield* copyFixture();
        const config = { ...baseConfig("generated"), targets: [zoned({})] };
        const zoneOf = (input: Input<string>) =>
          compilerFor(root, input).pipe(
            Effect.flatMap((compiler) => compiler.check),
            Effect.flatMap((result) => targetNamed(result, "zoned")),
            Effect.map((target) => target.files["zone.txt"]),
          );
        assert.strictEqual(yield* zoneOf(config), "none");
        assert.strictEqual(yield* zoneOf({ ...config, timeZone: "Asia/Tokyo" }), "Asia/Tokyo");
      }),
    );

    scoped.effect("checks the project without writing its output", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* copyFixture();
        const compiler = yield* compilerFor(root, baseConfig("generated"));
        const result = yield* compiler.check;
        const target = yield* targetNamed(result, "per-message");
        assert.lengthOf(Record.keys(target.files), 9);
        assert.deepStrictEqual(target.written, []);
        assert.isFalse(yield* fs.exists(path.join(root, "generated")));
      }),
    );

    scoped.effect("writes only what changed, byte for byte, and removes stale files", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* copyFixture();
        const out = path.join(root, "generated");
        const run = buildWith(root, baseConfig("generated"));
        const files = Effect.fnUntraced(function* (result: BuildResult, name: string) {
          const target = yield* targetNamed(result, name);

          return { written: target.written, removed: target.removed };
        });

        const first = yield* run;
        assert.lengthOf((yield* files(first, "per-message")).written, 9);
        const before = yield* fs.readFileString(path.join(out, "debug", "ir.json"));

        const second = yield* run;
        assert.deepStrictEqual(yield* files(second, "per-message"), { written: [], removed: [] });
        assert.deepStrictEqual(yield* files(second, "debug"), { written: [], removed: [] });
        assert.strictEqual(yield* fs.readFileString(path.join(out, "debug", "ir.json")), before);

        // German gains a translation of `invite`: only its German file changes.
        const de = path.join(root, "translations", "de.json");
        const text = yield* fs.readFileString(de);
        yield* fs.writeFileString(
          de,
          text.replace('"greeting"', '"invite": "{$host} hat dich eingeladen",\n    "greeting"'),
        );
        const third = yield* run;
        assert.deepStrictEqual((yield* files(third, "per-message")).written, ["de/invite.txt"]);
        assert.deepStrictEqual((yield* files(third, "debug")).written, ["ir.json"]);

        // Arabic leaves the project: its files go.
        const fourth = yield* buildWith(root, {
          ...baseConfig("generated"),
          locales: ["en", "de"],
        });
        assert.deepStrictEqual((yield* files(fourth, "per-message")).removed, [
          "ar/greeting.txt",
          "ar/invite.txt",
          "ar/items.txt",
        ]);
        assert.isFalse(yield* fs.exists(path.join(out, "per-message", "ar", "items.txt")));
      }),
    );

    scoped.effect("rejects traversal and absolute paths in the previous manifest", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* copyFixture();
        const out = path.join(root, "generated");
        const directory = path.join(out, "per-message");
        const manifest = path.join(directory, ".effect-l10n-manifest.json");
        const outside = path.join(out, "outside.txt");
        const absoluteOutside = path.join(root, "absolute-outside.txt");
        const absoluteInside = path.join(directory, "absolute-inside.txt");
        const stale = path.join(directory, "stale.txt");
        yield* fs.makeDirectory(directory, { recursive: true });
        yield* Effect.forEach(
          [outside, absoluteOutside, absoluteInside, stale],
          (file) => fs.writeFileString(file, "keep"),
          { concurrency: 1, discard: true },
        );
        const cases = [
          ["../outside.txt", outside],
          [absoluteOutside, absoluteOutside],
          [absoluteInside, absoluteInside],
        ] as const;
        yield* Effect.forEach(
          cases,
          ([entry, survivor]) =>
            Effect.gen(function* () {
              yield* fs.writeFileString(manifest, json(["stale.txt", entry]));
              const error = yield* Effect.flip(
                buildWith(root, { ...baseConfig("generated"), targets: [perMessage({})] }),
              );
              assert.strictEqual(error._tag, "CompileError");
              if (Predicate.isTagged(error, "CompileError")) {
                assert.strictEqual(error.reason._tag, "OutputError");
                if (Predicate.isTagged(error.reason, "OutputError")) {
                  assert.strictEqual(error.reason.file, entry);
                }
              }
              assert.strictEqual(yield* fs.readFileString(survivor), "keep");
              assert.strictEqual(yield* fs.readFileString(stale), "keep");
            }),
          { concurrency: 1, discard: true },
        );
      }),
    );

    scoped.effect("reports a failing or unknown target and still runs the others", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const out = yield* fs.makeTempDirectoryScoped();
        const result = yield* buildWith(fixture, {
          ...baseConfig(out),
          targets: [failing({}), defineTarget("mystery", Schema.Struct({}))({}), perMessage({})],
        });
        assert.deepStrictEqual(
          Array.map(result.targets, (target) => [
            target.target,
            target.emitted,
            Array.map(target.diagnostics, (diagnostic) => diagnostic.code),
          ]),
          [
            ["failing", false, ["target-failed"]],
            ["mystery", false, ["unknown-target"]],
            ["per-message", true, []],
          ],
        );
        assert.isFalse(result.ok);
      }),
    );

    scoped.effect("reports what a target's check finds, located, and keeps its files", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const out = yield* fs.makeTempDirectoryScoped();
        const result = yield* buildWith(fixture, {
          ...baseConfig(out),
          targets: [picky({})],
          severities: { "unsupported-feature": "warning" },
        });
        const target = yield* targetNamed(result, "picky");
        assert.isTrue(target.emitted);
        assert.deepStrictEqual(
          Array.map(
            Array.filter(
              target.diagnostics,
              (diagnostic) => diagnostic.code === "unsupported-feature",
            ),
            (diagnostic) => [
              diagnostic.severity,
              diagnostic.messageId,
              diagnostic.locale,
              diagnostic.file,
            ],
          ),
          [
            ["warning", "greeting", "ar", "src/app.messages.ts"],
            ["warning", "invite", "ar", "src/app.messages.ts"],
            ["warning", "items", "ar", "src/app.messages.ts"],
          ],
        );
      }),
    );

    scoped.effect("builds regional variants over a translation layer", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped();
        const message = new URL("../Message.ts", import.meta.url).pathname;
        const catalog = (colour: string) =>
          `import * as Message from ${json(message)};
export const colour = Message.make(${json(colour)});
export const greeting = Message.make("Hello, {$name}!");
`;
        const translations = (locale: string, messages: Record.ReadonlyRecord<string, unknown>) =>
          fs.writeFileString(
            path.join(root, "translations", `${locale}.json`),
            json({ locale, messages }),
          );
        yield* fs.makeDirectory(path.join(root, "translations"), { recursive: true });
        yield* fs.writeFileString(path.join(root, "app.messages.ts"), catalog("Color"));
        yield* translations("en-001", {
          colour: { source: "Colour", sourceHash: hashSource("Color") },
        });
        yield* translations("en-AU", { greeting: "G'day, {$name}!" });
        yield* translations("en-GB", {});
        const config: Input<string, string> = {
          sourceLocale: "en",
          locales: ["en", "en-AU", "en-GB"],
          layers: ["en-001"],
          variants: { "en-AU": "en-001", "en-GB": "en-001" },
          catalogs: ["*.messages.ts"],
          outDir: "generated",
          targets: [perMessage({}), varied({})],
          severities: { "missing-translation": "error" },
        };
        const compiler = yield* compilerFor(root, config);

        const first = yield* compiler.check;
        assert.deepStrictEqual(first.all, []);
        const target = yield* targetNamed(first, "per-message");
        assert.deepStrictEqual(Array.sort(Record.keys(target.files), Order.String), [
          "en-AU/colour.txt",
          "en-AU/greeting.txt",
          "en-GB/colour.txt",
          "en-GB/greeting.txt",
          "en/colour.txt",
          "en/greeting.txt",
        ]);
        assert.deepStrictEqual(
          [target.files["en-AU/colour.txt"], target.files["en-AU/greeting.txt"]],
          ["en-001 1\n", "en-AU 1\n"],
        );
        const { files } = yield* targetNamed(first, "varied");
        assert.strictEqual(files["variants.json"], json(config.variants));

        yield* fs.writeFileString(path.join(root, "app.messages.ts"), catalog("Colors"));
        const changed = yield* compiler.check;
        assert.deepStrictEqual(
          Array.map(changed.all, (diagnostic) => [
            diagnostic.code,
            diagnostic.messageId,
            diagnostic.locale,
          ]),
          [["stale-translation", "colour", "en-001"]],
        );
      }),
    );

    scoped.effect("fails when the file watcher fails", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const out = yield* fs.makeTempDirectoryScoped();
        const compiler = yield* compilerFor(
          fixture,
          baseConfig(out),
          withWatch(() =>
            Stream.fail(
              PlatformError.systemError({
                _tag: "Unknown",
                module: "FileSystem",
                method: "watch",
                description: "ENOSPC: no space left on device",
              }),
            ),
          ),
        );
        const error = yield* Effect.flip(compiler.watch.pipe(Stream.runDrain));
        assert.strictEqual(error.reason._tag, "WatchError");
        assert.include(error.message, "ENOSPC");
        assert.include(error.message, "fs.inotify.max_user_watches");
      }),
    );

    scoped.effect("fails when the file watcher ends unexpectedly", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const out = yield* fs.makeTempDirectoryScoped();
        const compiler = yield* compilerFor(
          fixture,
          baseConfig(out),
          withWatch((_path, options) =>
            Stream.empty.pipe(Stream.onStart(Effect.sync(() => options?.onReady?.()))),
          ),
        );
        const error = yield* Effect.flip(compiler.watch.pipe(Stream.runDrain));
        assert.strictEqual(error.reason._tag, "WatchError");
        assert.include(error.message, "Stopped watching");
      }),
    );

    scoped.effect("rebuilds once per burst of changes in watch mode", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* copyFixture();
        const out = yield* fs.makeTempDirectoryScoped();
        const events = yield* Queue.unbounded<FileSystem.WatchEvent>();
        const builds = yield* Queue.unbounded<Result.Result<BuildResult, unknown>>();
        const watched = withWatch((_path, options) =>
          Stream.fromQueue(events).pipe(Stream.onStart(Effect.sync(() => options?.onReady?.()))),
        );
        const compiler = yield* compilerFor(root, baseConfig(out), watched);
        yield* compiler.watch.pipe(
          Stream.runForEach((build) => Queue.offer(builds, build)),
          Effect.forkChild,
        );
        assert.isTrue(Result.isSuccess(yield* Queue.take(builds)));

        yield* offerAll(events, [
          "src/app.messages.ts",
          "translations/de.json",
          "src/app.messages.ts",
          `${out}/debug/ir.json`,
        ]);
        yield* drain(events);
        yield* TestClock.adjust("50 millis");
        yield* drain(events);
        assert.strictEqual(yield* Queue.size(builds), 0);
        yield* TestClock.adjust("50 millis");
        assert.isTrue(Result.isSuccess(yield* Queue.take(builds)));

        yield* offerAll(events, [`${out}/debug/ir.json`]);
        yield* drain(events);
        yield* TestClock.adjust("1 second");
        yield* drain(events);
        const catalog = path.join(root, "src/app.messages.ts");
        const source = yield* fs.readFileString(catalog);
        yield* fs.writeFileString(
          catalog,
          `${source}\nexport const extra = Message.make("Extra");\n`,
        );
        yield* offerAll(events, ["src/app.messages.ts"]);
        yield* drain(events);
        yield* TestClock.adjust("100 millis");
        const rebuilt = yield* Queue.take(builds);
        assert.isTrue(Result.isSuccess(rebuilt));
        if (Result.isSuccess(rebuilt)) {
          assert.isTrue(
            Array.some(rebuilt.success.project.messages, (message) => message.id === "extra"),
          );
        }
      }),
    );
  });
});
