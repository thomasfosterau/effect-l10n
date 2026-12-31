/**
 * The compiler on Node: a layer that reads `effect-l10n.config.ts` and the
 * project's files from disk, and `compile`, a Promise API for scripts that
 * don't use Effect. `compile` is the only function that runs an Effect
 * runtime.
 *
 * @since 0.1.0
 */
import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { type BuildResult, Compiler, type ProjectOptions } from "../compiler/Compiler";
import type { ConfigError } from "../Config";
import { ModuleLoader } from "../ModuleLoader";
import * as Report from "../Report";

/**
 * Where the project is and how to compile it: `Compiler.ProjectOptions`.
 *
 * @category models
 * @since 0.1.0
 */
export type Options = ProjectOptions;

const platform = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);

/**
 * The compiler for the project at `options.cwd`, with its config and files
 * read through Node.
 *
 * @category layers
 * @since 0.1.0
 */
export const layer = (options: Options = {}): Layer.Layer<Compiler, ConfigError> =>
  Compiler.layerFromConfig(options).pipe(
    Layer.provide(ModuleLoader.layer),
    Layer.provide(platform),
  );

/**
 * What `compile` resolves to: the build, whether it has no errors, and its
 * findings rendered as text.
 *
 * @category models
 * @since 0.1.0
 */
export interface CompileResult {
  readonly ok: boolean;
  readonly result: BuildResult;
  readonly report: string;
}

/**
 * Builds the project once and resolves to its result. It rejects with a
 * `ConfigError` or `CompileError` when the project can't be loaded or its
 * output can't be written; findings, errors among them, are in the result.
 *
 * @category running
 * @since 0.1.0
 */
export const compile = (options: Options = {}): Promise<CompileResult> => {
  const runtime = ManagedRuntime.make(layer(options));
  return runtime
    .runPromise(
      Effect.gen(function* () {
        const compiler = yield* Compiler;
        const result = yield* compiler.build;
        const located = yield* compiler.locate(result);

        return { ok: result.ok, result, report: Report.text(located) };
      }),
    )
    .finally(() => runtime.dispose());
};
