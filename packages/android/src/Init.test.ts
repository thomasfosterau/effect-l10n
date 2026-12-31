// End to end: the installed `effect-l10n` command sets up an Android project, and
// compiles what it wrote with this package's `dist/`. The project sits under
// `.e2e/`, inside this package, so that its imports resolve.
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
import * as Stream from "effect/Stream";

const bin = new URL("../node_modules/.bin/effect-l10n", import.meta.url).pathname;
const scratch = new URL("../.e2e/", import.meta.url).pathname;

const platform = NodeChildProcessSpawner.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer)),
);

/** Runs the command in `cwd` to its end: its exit code, and what it printed. */
const exec = (args: ReadonlyArray<string>, cwd: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const handle = yield* spawner.spawn(
        ChildProcess.make(bin, args, {
          cwd,
          env: { NO_COLOR: "1" },
          extendEnv: true,
        }),
      );
      const [output, code] = yield* Effect.all(
        [handle.all.pipe(Stream.decodeText(), Stream.mkString), handle.exitCode],
        { concurrency: "unbounded" },
      );

      return { output, code: Number(code) };
    }),
  );

describe("effect-l10n init", () => {
  it.layer(platform)((scoped) => {
    scoped.effect("sets up an Android project that compiles", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        yield* fs.makeDirectory(scratch, { recursive: true });
        const cwd = yield* fs.makeTempDirectoryScoped({ directory: scratch });
        yield* fs.makeDirectory(path.join(cwd, "app"));
        yield* fs.writeFileString(
          path.join(cwd, "app", "build.gradle.kts"),
          'plugins { id("com.android.application") }\n\nandroid {\n    namespace = "com.example.app"\n}\n',
        );
        const init = yield* exec(["init", "--yes"], cwd);
        assert.strictEqual(init.code, 0, init.output);
        const compile = yield* exec(["compile"], cwd);
        assert.strictEqual(compile.code, 0, compile.output);
        const kotlin = path.join(cwd, "generated", "l10n", "android", "kotlin");
        assert.include(
          yield* fs.readFileString(path.join(kotlin, "com", "example", "app", "l10n", "L10n.kt")),
          "import com.example.app.R",
        );
      }),
    );
  });
});
