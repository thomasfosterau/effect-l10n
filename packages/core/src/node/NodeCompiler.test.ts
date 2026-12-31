import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { compile, type Options } from "./NodeCompiler";

class Rejected extends Schema.TaggedError<Rejected, { readonly brand: unique symbol }>()(
  "Rejected",
  { cause: Schema.Unknown },
) {}

const run = (options: Options) =>
  Effect.tryPromise({ try: () => compile(options), catch: (cause) => new Rejected({ cause }) });

const cwd = new URL("__fixtures__/app/", import.meta.url).pathname;
const ssr = new URL("../../../../examples/ssr/", import.meta.url).pathname;

describe("compile", () => {
  it.layer(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer))((scoped) => {
    scoped.effect("builds a project from its config through the Promise API", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const outDir = yield* fs.makeTempDirectoryScoped();
        const { ok, result, report } = yield* run({ cwd, outDir });
        assert.isFalse(ok);
        assert.deepStrictEqual(
          result.targets.map((target) => [target.target, target.written]),
          [["debug", ["ir.json"]]],
        );
        const ir = yield* fs.readFileString(path.join(outDir, "debug", "ir.json"));
        assert.include(ir, '"id": "greeting"');
        assert.include(report, "error[syntax-error]");
        assert.include(report, "--> src/app.messages.ts:5:");
      }),
    );

    scoped.effect("builds only the targets named", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const outDir = yield* fs.makeTempDirectoryScoped();
        const { result } = yield* run({ cwd, outDir, targets: ["debug"] });
        assert.deepStrictEqual(
          result.targets.map((target) => target.target),
          ["debug"],
        );
        const error = yield* Effect.flip(run({ cwd, outDir, targets: ["web"] }));
        assert.propertyVal(error.cause, "_tag", "ConfigError");
      }),
    );

    scoped.effect("builds the SSR example with its workspace imports", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const outDir = yield* fs.makeTempDirectoryScoped();
        const { ok, result, report } = yield* run({ cwd: ssr, outDir });
        assert.isTrue(ok, report);
        assert.deepStrictEqual(
          result.targets.map((target) => target.target),
          ["web"],
        );
        assert.isTrue(yield* fs.exists(path.join(outDir, "web", "messages.js")));
      }),
    );

    scoped.effect("rejects when the config can't be loaded", () =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(run({ cwd, config: "missing.config.ts" }));
        assert.propertyVal(error.cause, "_tag", "ConfigError");
      }),
    );
  });
});
