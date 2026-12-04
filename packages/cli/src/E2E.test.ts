// Runs the built `effect-l10n` binary (`dist/bin.js`, which the package's
// `test:unit` task builds first) against copies of the fixture projects.
// The copies sit under `.e2e/` so their imports resolve through this
// package's `node_modules`.
import * as NodeChildProcessSpawner from "@effect/platform-node-shared/NodeChildProcessSpawner";
import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { assert, describe, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import * as TestClock from "effect/testing/TestClock";

const here = new URL(".", import.meta.url).pathname;
const bin = new URL("../dist/bin.js", import.meta.url).pathname;
const scratch = new URL("../.e2e/", import.meta.url).pathname;

const platform = NodeChildProcessSpawner.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer)),
);

const text = <E>(stream: Stream.Stream<Uint8Array, E>) =>
  stream.pipe(Stream.decodeText(), Stream.mkString);

const command = (args: ReadonlyArray<string>, cwd: string) =>
  ChildProcess.make(process.execPath, [bin, ...args], {
    cwd,
    env: { NO_COLOR: "1" },
    extendEnv: true,
  });

/** Runs the binary in `cwd` to its end. */
const exec = (args: ReadonlyArray<string>, cwd: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const handle = yield* spawner.spawn(command(args, cwd));
      const [stdout, stderr, code] = yield* Effect.all(
        [text(handle.stdout), text(handle.stderr), handle.exitCode],
        { concurrency: "unbounded" },
      );
      return { stdout, stderr, code: Number(code) };
    }),
  );

/** A copy of the fixture `name` (or an empty directory), removed after the test. */
const copy = Effect.fn("copy")(function* (name?: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.makeDirectory(scratch, { recursive: true });
  const root = yield* fs.makeTempDirectoryScoped({ directory: scratch });
  if (name !== undefined) {
    yield* fs.copy(path.join(here, "__fixtures__", name), root, { overwrite: true });
  }
  return root;
});

describe("the effect-l10n binary", () => {
  it.layer(platform)((scoped) => {
    scoped.effect("compiles the web fixture", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = yield* copy("web");
        const { code, stdout, stderr } = yield* exec(["compile"], root);
        assert.strictEqual(code, 0);
        assert.include(stdout, "warning[missing-translation]: No translation (items, de)");
        assert.include(stderr, "Compiled 2 messages in 2 locales for web: 1 warning.");
        const greeting = yield* fs.readFileString(
          `${root}/generated/l10n/web/messages/greeting.js`,
        );
        assert.include(greeting, "Hallo");
      }),
    );

    scoped.effect("compiles the Apple fixture, and validates it as JSON", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = yield* copy("apple");
        const compiled = yield* exec(["compile", "--target", "apple"], root);
        assert.strictEqual(compiled.code, 0, compiled.stderr);
        assert.isTrue(yield* fs.exists(`${root}/generated/l10n/apple/Localizable.xcstrings`));
        const validated = yield* exec(["validate", "--format", "json"], root);
        assert.deepStrictEqual([validated.code, validated.stdout], [0, "[]\n"]);
      }),
    );

    scoped.effect("exits with 1 on an error, with GitHub annotations", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = yield* copy("web");
        yield* fs.writeFileString(
          `${root}/src/broken.messages.ts`,
          'import * as Message from "@thomasfosterau/effect-l10n/Message";\n\nexport const oops = Message.make("{$name");\n',
        );
        const { code, stdout } = yield* exec(["validate", "--format", "github"], root);
        assert.strictEqual(code, 1);
        assert.match(stdout, /^::error file=src\/broken\.messages\.ts,line=3,/m);
        assert.isFalse(yield* fs.exists(`${root}/generated`));
      }),
    );

    scoped.effect("reports a missing config without a stack trace", () =>
      Effect.gen(function* () {
        const root = yield* copy();
        const { code, stderr } = yield* exec(["compile"], root);
        assert.strictEqual(code, 1);
        assert.match(stderr, /^error: .*effect-l10n\.config\.ts/);
        assert.notInclude(stderr, "    at ");
      }),
    );

    scoped.effect("scaffolds a Swift package that then compiles", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = yield* copy();
        yield* fs.writeFileString(`${root}/Package.swift`, "// swift-tools-version: 6.0\n");
        const init = yield* exec(["init", "--locales", "en,de"], root);
        assert.strictEqual(init.code, 0, init.stderr);
        assert.include(init.stderr, "Wrote effect-l10n.config.ts");
        const compiled = yield* exec(["compile", "--log-level", "warn"], root);
        assert.deepStrictEqual([compiled.code, compiled.stderr], [0, ""]);
        assert.isTrue(yield* fs.exists(`${root}/generated/l10n/apple/L10n.swift`));
      }),
    );
    scoped.effect(
      "rebuilds on a change while watching, and stops on SIGINT",
      // On the live clock: the test waits, and killing the process does too.
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
          const root = yield* copy("web");
          const handle = yield* spawner.spawn(command(["watch"], root));
          const started = yield* Deferred.make<void>();
          const seen: Array<string> = [];
          const watching = yield* handle.stderr.pipe(
            Stream.decodeText(),
            Stream.splitLines,
            Stream.tap((line) => Effect.sync(() => seen.push(line))),
            Stream.filter((line) => Str.startsWith("Watching")(line)),
            Stream.tap(() => Deferred.succeed(started, undefined)),
            Stream.take(2),
            Stream.runDrain,
            Effect.forkScoped,
          );
          yield* Deferred.await(started);
          // The watcher subscribes once the first build is reported.
          yield* Effect.sleep(Duration.millis(500));
          yield* fs.writeFileString(
            `${root}/src/more.messages.ts`,
            'import * as Message from "@thomasfosterau/effect-l10n/Message";\n\nexport const bye = Message.make("Bye!");\n',
          );
          yield* Fiber.join(watching);
          yield* handle.kill({ killSignal: "SIGINT" });
          const code = yield* handle.exitCode;
          assert.include(
            Arr.join(seen, "\n"),
            "Compiled 3 messages in 2 locales for web: 2 warnings.",
          );
          assert.strictEqual(Number(code), 130);
          assert.isTrue(yield* fs.exists(`${root}/generated/l10n/web/messages/bye.js`));
        }).pipe(TestClock.withLive),
      60_000,
    );
  });
});
