// One plugin instance's view of the project: its last build, and which file
// changes need another.
import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { type CompileError, Compiler } from "@thomasfosterau/effect-l10n/compiler/Compiler";
import type { FileTree } from "@thomasfosterau/effect-l10n/compiler/Target";
import { type Config, ConfigError, ProjectConfig } from "@thomasfosterau/effect-l10n/Config";
import { ModuleLoadError } from "@thomasfosterau/effect-l10n/ModuleLoader";
import * as Report from "@thomasfosterau/effect-l10n/Report";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Eq from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Struct from "effect/Struct";
import { normalizePath } from "vite";
import * as Loader from "./loader";
import * as Virtual from "./virtual";

export interface Settings {
  /** Vite's root, which `cwd` is relative to; the other paths are relative to `cwd`. */
  readonly root: string;
  readonly cwd: string;
  readonly config: string;
  readonly target: string;
  readonly outDir: Option.Option<string>;
  /** Whether the output is served as virtual modules, instead of written. */
  readonly virtual: boolean;
  /** Where the virtual modules' declarations are written, if anywhere. */
  readonly declarations: Option.Option<string>;
}

/** Why the output can't be trusted, as the terminal and the overlay show it. */
export interface Problem {
  readonly message: string;
  /** Code frames of what is wrong, or nothing when the message says it all. */
  readonly frame: string;
  readonly at: Option.Option<{
    readonly file: string;
    readonly line: number;
    readonly column: number;
  }>;
}

export interface State {
  /** The last output the project compiled to; it survives a failed build. */
  readonly files: Option.Option<FileTree>;
  readonly problem: Option.Option<Problem>;
  /** Whether the project didn't load, so no output is newer than `files`. */
  readonly failed: boolean;
  /** The warnings of the last build, rendered. */
  readonly warnings: string;
  /** The absolute directories the project's translations and output are in. */
  readonly directories: Option.Option<{ readonly translations: string; readonly output: string }>;
}

/** What a build changed: the output files that differ, and the new state. */
export interface Outcome {
  readonly state: State;
  readonly changed: ReadonlyArray<string>;
}

const initial: State = {
  files: Option.none(),
  problem: Option.none(),
  failed: false,
  warnings: "",
  directories: Option.none(),
};

/** The file system and paths a session needs. */
export const platform = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);

/** The config with only the plugin's target, and its `outDir` if the plugin sets one. */
const narrow = (config: Config, settings: Settings): Effect.Effect<Config, ConfigError> => {
  const targets = Arr.filter(config.targets, (t) => t.target === settings.target);
  return Arr.isReadonlyArrayEmpty(targets)
    ? Effect.fail(
        new ConfigError({
          file: settings.config,
          details: `there is no target named ${settings.target} for the Vite plugin to build`,
        }),
      )
    : Effect.succeed({
        ...config,
        targets,
        outDir: Option.getOrElse(settings.outDir, () => config.outDir),
      });
};

const isError = ({ diagnostic }: Report.Located) => diagnostic.severity === "error";

const errorsProblem = (
  located: ReadonlyArray<Report.Located>,
  resolve: (file: string) => string,
): Option.Option<Problem> => {
  const errors = Arr.filter(located, isError);
  return Option.map(Arr.head(errors), ({ diagnostic, start }) => ({
    message: errors.length === 1 ? diagnostic.message : `${errors.length} errors in the messages`,
    frame: Report.text(errors),
    at: Option.map(
      Option.all([Option.fromUndefinedOr(diagnostic.file), Option.fromUndefinedOr(start)]),
      ([file, { line, column }]) => ({ file: resolve(file), line, column }),
    ),
  }));
};

const isModuleLoadError = Schema.is(ModuleLoadError);

const failureProblem = (error: CompileError | ConfigError): Problem => ({
  message: error.message,
  frame: "",
  at: Option.flatMap(
    Option.liftPredicate(
      P.isTagged(error, "CompileError") ? error.reason : error,
      isModuleLoadError,
    ),
    ({ file, line, column }) =>
      Option.map(Option.fromUndefinedOr(line), (at) => ({ file, line: at, column: column ?? 0 })),
  ),
});

const treeOf = (state: State): FileTree => Option.getOrElse(state.files, (): FileTree => ({}));

const isInside = (directory: string, file: string) => file.startsWith(`${directory}/`);

const differences = (before: FileTree, after: FileTree): ReadonlyArray<string> =>
  Arr.filter(
    Arr.dedupe([...R.keys(before), ...R.keys(after)]),
    (file) => !Eq.equals(R.get(before, file), R.get(after, file)),
  );

const sourcePattern = /\.(?:json|[cm]?[jt]s)$/;

export interface Session {
  readonly state: Effect.Effect<State>;
  /** The state once there has been a build, which it runs if there hasn't. */
  readonly ready: Effect.Effect<State>;
  /** Builds the project; builds run one at a time. */
  readonly compile: Effect.Effect<Outcome>;
  /** Whether a change to `file` can change the build. */
  readonly affects: (file: string, isNewOrGone: boolean) => Effect.Effect<boolean>;
  /** Has the next build load `file` again, once any build in progress ends. */
  readonly invalidate: (file: string) => Effect.Effect<void>;
  /** Every file and directory the builds so far read. */
  readonly inputs: Effect.Effect<ReadonlyArray<string>>;
}

export const make = Effect.fnUntraced(function* (
  raw: Settings,
): Effect.fn.Return<Session, never, FileSystem.FileSystem | Path.Path> {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const cache = yield* Loader.makeCache;
  const ref = yield* Ref.make(initial);
  const oneAtATime = yield* Semaphore.make(1);
  const cwd = path.resolve(raw.root, raw.cwd);
  const resolve = (file: string) => normalizePath(path.resolve(cwd, file));
  const settings: Settings = {
    ...raw,
    cwd: normalizePath(cwd),
    config: resolve(raw.config),
    declarations: Option.map(raw.declarations, resolve),
  };

  const config = Layer.effect(
    ProjectConfig,
    Effect.flatMap(Effect.service(ProjectConfig), (loaded) => narrow(loaded, settings)),
  ).pipe(Layer.provide(ProjectConfig.layer(settings.config)));
  const compiler = Compiler.layer({ root: settings.cwd }).pipe(
    Layer.provideMerge(config),
    Layer.provide(Loader.layer(cache)),
    Layer.provide(platform),
  );

  const writeDeclarations = (files: FileTree) =>
    Option.match(settings.declarations, {
      onNone: () => Effect.void,
      onSome: (file) => {
        const contents = Virtual.declarations(files);
        return fs.readFileString(file).pipe(
          Effect.option,
          Effect.flatMap((existing) =>
            Option.contains(existing, contents)
              ? Effect.void
              : Effect.andThen(
                  fs.makeDirectory(path.dirname(file), { recursive: true }),
                  fs.writeFileString(file, contents),
                ),
          ),
          Effect.mapError((error) => new ConfigError({ file, details: error.message })),
        );
      },
    });

  const run = Effect.gen(function* () {
    const { translations, outDir } = yield* ProjectConfig;
    yield* Ref.update(
      ref,
      Struct.assign({
        directories: Option.some({
          translations: resolve(translations.dir),
          output: resolve(outDir),
        }),
      }),
    );
    const service = yield* Compiler;
    const result = yield* settings.virtual ? service.check : service.build;
    const located = yield* service.locate(result);
    const files = Option.map(
      Arr.findFirst(result.targets, (t) => t.emitted),
      (t) => t.files,
    );
    if (settings.virtual) {
      yield* Option.match(files, { onNone: () => Effect.void, onSome: writeDeclarations });
    }
    return {
      files,
      problem: errorsProblem(located, resolve),
      warnings: Report.text(Arr.filter(located, (l) => !isError(l))),
    };
  });

  const build = Effect.gen(function* () {
    const before = yield* Ref.get(ref);
    const result = yield* Effect.result(
      // The config is part of the layer, so each build reads it again.
      Effect.scoped(
        Effect.flatMap(Layer.build(compiler), (context) => Effect.provide(run, context)),
      ),
    );
    const state = yield* Ref.updateAndGet(ref, (current) =>
      Result.match(result, {
        onFailure: (error): State => ({
          ...current,
          problem: Option.some(failureProblem(error)),
          failed: true,
        }),
        onSuccess: ({ files, problem, warnings }): State => ({
          ...current,
          files: Option.orElse(files, () => current.files),
          problem,
          warnings,
          failed: false,
        }),
      }),
    );
    return { state, changed: differences(treeOf(before), treeOf(state)) };
  }).pipe(Effect.withSpan("VitePlugin.compile"));

  const ready = Effect.filterOrElse(
    Ref.get(ref),
    (state) => Option.isSome(state.files) || Option.isSome(state.problem),
    () => Effect.map(build, (outcome) => outcome.state),
  );

  const affects = Effect.fnUntraced(function* (file: string, isNewOrGone: boolean) {
    const { directories, failed } = yield* Ref.get(ref);
    const isOutput =
      Option.exists(directories, ({ output }) => isInside(output, file)) ||
      Option.contains(settings.declarations, file) ||
      file.includes("/node_modules/");
    if (isOutput || !sourcePattern.test(file)) return false;
    return (
      HashSet.has(yield* Ref.get(cache.files), file) ||
      Option.exists(directories, ({ translations }) => isInside(translations, file)) ||
      // A new file may match a catalog glob, and a project that didn't load
      // may be waiting for any of its files.
      ((isNewOrGone || failed) && isInside(settings.cwd, file))
    );
  });

  const inputs = Effect.zipWith(Ref.get(cache.files), Ref.get(ref), (files, { directories }) => [
    ...files,
    ...Arr.fromOption(Option.map(directories, (d) => d.translations)),
  ]);

  return {
    state: Ref.get(ref),
    ready: oneAtATime.withPermits(1)(ready),
    compile: oneAtATime.withPermits(1)(build),
    affects,
    invalidate: (file) => oneAtATime.withPermits(1)(Loader.invalidate(cache, file)),
    inputs,
  };
});
