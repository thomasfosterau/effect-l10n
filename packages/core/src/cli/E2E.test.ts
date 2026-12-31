// Runs the built `effect-l10n` binary (`dist/cli/bin.js`, which the package's
// `test:unit` task builds first) against copies of the fixture projects.
// The copies sit under `.e2e/`, inside this package, so their imports of
// `@thomasfosterau/effect-l10n` resolve to its own `dist/`.
import * as NodeChildProcessSpawner from "@effect/platform-node-shared/NodeChildProcessSpawner";
import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { assert, describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import * as TestClock from "effect/testing/TestClock";

const here = new URL(".", import.meta.url).pathname;
const bin = new URL("../../dist/cli/bin.js", import.meta.url).pathname;
const packageJson = new URL("../../package.json", import.meta.url).pathname;
const scratch = new URL("../../.e2e/", import.meta.url).pathname;

const PackageJson = Schema.fromJsonString(Schema.Struct({ version: Schema.String }));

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

/** A catalog whose one message reads `variable`. */
const catalogReading = (variable: string) =>
  `import * as Message from "@thomasfosterau/effect-l10n/Message";\n\nexport const greeting = Message.make("Hello, {$${variable}}!");\n`;

describe("the effect-l10n binary", () => {
  it.layer(platform)((scoped) => {
    scoped.effect("prints the package's version for --version", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = yield* copy();
        const { code, stdout } = yield* exec(["--version"], root);
        const { version } = yield* Schema.decodeEffect(PackageJson)(
          yield* fs.readFileString(packageJson),
        );
        assert.strictEqual(code, 0);
        assert.include(stdout, version);
      }),
    );

    scoped.effect(
      "compiles the fixture, failing on a missing translation, and validates it as JSON",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const root = yield* copy("app");
          const { code, stdout, stderr } = yield* exec(["compile"], root);
          assert.strictEqual(code, 1, stderr);
          assert.include(stdout, "error[missing-translation]: No translation (items, de)");
          assert.include(stderr, "Compiled 2 messages in 2 locales for debug: 1 error.");
          const ir = yield* fs.readFileString(`${root}/generated/l10n/debug/ir.json`);
          assert.include(ir, "Hallo");
          const validated = yield* exec(["validate", "--format", "json"], root);
          assert.strictEqual(validated.code, 1);
          assert.include(validated.stdout, '"code": "missing-translation"');
        }),
    );

    scoped.effect("exits with 1 on an error, with GitHub annotations", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = yield* copy("app");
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

    scoped.effect("scaffolds a Swift package", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = yield* copy();
        yield* fs.writeFileString(`${root}/Package.swift`, "// swift-tools-version: 6.0\n");
        const init = yield* exec(["init", "--locales", "en,de"], root);
        assert.strictEqual(init.code, 0, init.stderr);
        assert.include(init.stderr, "Wrote effect-l10n.config.ts");
        assert.include(
          yield* fs.readFileString(`${root}/effect-l10n.config.ts`),
          "targets: [apple({})],",
        );
        assert.isTrue(yield* fs.exists(`${root}/translations/de.json`));
      }),
    );

    scoped.effect(
      "rebuilds on a change while watching, and stops on SIGINT",
      // On the live clock: the test waits, and killing the process does too.
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
          const root = yield* copy("app");
          const handle = yield* spawner.spawn(command(["watch"], root));
          const started = yield* Deferred.make<void>();
          const rebuilt = yield* Deferred.make<void>();
          const seen: Array<string> = [];
          const watching = yield* handle.stderr.pipe(
            Stream.decodeText(),
            Stream.splitLines,
            Stream.tap((line) => Effect.sync(() => seen.push(line))),
            Stream.tap((line) =>
              String.startsWith("Watching")(line)
                ? Deferred.succeed(started, undefined)
                : String.includes("Compiled 3 messages")(line)
                  ? Deferred.succeed(rebuilt, undefined)
                  : Effect.void,
            ),
            Stream.runDrain,
            Effect.forkScoped,
          );
          yield* Deferred.await(started);
          yield* fs.writeFileString(
            `${root}/src/more.messages.ts`,
            'import * as Message from "@thomasfosterau/effect-l10n/Message";\n\nexport const bye = Message.make("Bye!");\n',
          );
          yield* Deferred.await(rebuilt);
          yield* handle.kill({ killSignal: "SIGINT" });
          const code = yield* handle.exitCode;
          yield* Fiber.join(watching);
          assert.include(
            Array.join(seen, "\n"),
            "Compiled 3 messages in 2 locales for debug: 2 errors.",
          );
          assert.strictEqual(Number(code), 130);
          assert.include(
            yield* fs.readFileString(`${root}/generated/l10n/debug/ir.json`),
            '"id": "bye"',
          );
        }).pipe(TestClock.withLive),
      60_000,
    );

    scoped.effect(
      "sees an edit to a module that a translation or the config imports while watching",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
          const root = yield* copy("app");
          const write = (file: string, contents: string) =>
            fs.writeFileString(`${root}/${file}`, contents);
          yield* write("src/app.messages.ts", catalogReading("name"));
          yield* fs.remove(`${root}/translations/de.json`);
          yield* write("locales.ts", 'export const locales = ["en", "de"];\n');
          yield* write(
            "effect-l10n.config.ts",
            `import { debug } from "@thomasfosterau/effect-l10n/compiler/Debug";
import { locales } from "./locales.ts";

export default {
  sourceLocale: "en",
  locales,
  catalogs: ["src/**/*.messages.ts"],
  translations: { format: "json", dir: "translations", modules: true },
  targets: [debug({})],
};
`,
          );
          // It reads whatever variable the catalog it imported has, so with a
          // stale catalog its variable would be unknown to the source.
          yield* write(
            "translations/de.ts",
            `import * as Mf from "@thomasfosterau/effect-l10n/Mf";
import * as Translation from "@thomasfosterau/effect-l10n/Translation";
import * as catalog from "../src/app.messages.ts";

export default Translation.make(catalog, "de", {
  greeting: (variables) => Mf.t\`Hallo, \${Object.values(variables)[0]}!\`,
});
`,
          );
          const handle = yield* spawner.spawn(command(["watch"], root));
          const builds = yield* Queue.unbounded<string>();
          yield* handle.stderr.pipe(
            Stream.decodeText(),
            Stream.splitLines,
            Stream.filter(String.includes("Compiled")),
            Stream.runForEach((line) => Queue.offer(builds, line)),
            Effect.forkScoped,
          );
          // Creating the output directory can build once more, so each step
          // waits for the build that shows its edit.
          const until = (seen: (summary: string, ir: string) => boolean) =>
            Effect.all(
              [Queue.take(builds), fs.readFileString(`${root}/generated/l10n/debug/ir.json`)],
              { concurrency: 1 },
            ).pipe(Effect.repeat({ until: ([summary, ir]) => seen(summary, ir) }));
          yield* until((summary) => summary.includes("in 2 locales for debug: no problems."));
          yield* write("src/app.messages.ts", catalogReading("first"));
          yield* until(
            (summary, ir) => summary.includes("no problems.") && ir.includes('"name": "first"'),
          );
          yield* write("locales.ts", 'export const locales = ["en", "de", "fr"];\n');
          yield* until((summary) => summary.includes("in 3 locales for debug: 1 error."));
        }).pipe(TestClock.withLive),
      60_000,
    );
  });
});
