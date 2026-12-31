/**
 * A bundler plugin's view of a project: its last build, what that build
 * read, and which file changes need another. Each plugin brings its own way
 * to load the project's modules.
 *
 * @since 0.3.0
 */
import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { type CompileError, Compiler } from "../compiler/Compiler";
import type { FileTree } from "../compiler/Target";
import { type Config, ConfigError, ProjectConfig } from "../Config";
import { ModuleLoadError } from "../ModuleLoader";
import * as Report from "../Report";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as String from "effect/String";
import * as Struct from "effect/Struct";
import * as Modules from "./internal/modules";
import * as VirtualModules from "./VirtualModules";

/**
 * A module of the project that was run, or why it couldn't be, with the
 * files it is made of: its own and those it imports, as far as they are
 * known.
 *
 * @category models
 * @since 0.3.0
 */
export type Loaded = Modules.Loaded;

/**
 * Which project to build, and what to do with its output.
 *
 * @category options
 * @since 0.3.0
 */
export interface Settings {
  /** The bundler's root, which `cwd` is relative to; the other paths are relative to `cwd`. */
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

/**
 * Why the output can't be trusted, as a terminal and an overlay show it.
 *
 * @category models
 * @since 0.3.0
 */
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

/**
 * The project as its last build left it.
 *
 * @category models
 * @since 0.3.0
 */
export interface State {
  /** The last output the project compiled to; it survives a failed build. */
  readonly files: Option.Option<FileTree>;
  readonly problem: Option.Option<Problem>;
  /** Whether the project didn't load, so no output is newer than `files`. */
  readonly failed: boolean;
  /** The warnings of the last build, rendered. */
  readonly warnings: string;
  /** Where the project's files are, once its config has loaded. */
  readonly directories: Option.Option<{
    readonly translations: string;
    readonly output: string;
    /** The config's catalog globs, relative to the project's directory. */
    readonly catalogs: ReadonlyArray<string>;
  }>;
}

/**
 * What a build changed: the output files that differ, and the new state.
 *
 * @category models
 * @since 0.3.0
 */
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

/**
 * The file system and paths a session needs.
 *
 * @category layers
 * @since 0.3.0
 */
export const platform = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);

/** The config with only the plugin's target, and its `outDir` if the plugin sets one. */
const narrow = (config: Config, settings: Settings): Effect.Effect<Config, ConfigError> => {
  const targets = Array.filter(config.targets, (target) => target.target === settings.target);
  return Array.isReadonlyArrayEmpty(targets)
    ? Effect.fail(
        new ConfigError({
          file: settings.config,
          details: `there is no target named ${settings.target} for the plugin to build`,
        }),
      )
    : Effect.succeed({
        ...config,
        targets,
        // Another target's code may use what this one's doesn't.
        usedIn: [],
        outDir: Option.getOrElse(settings.outDir, () => config.outDir),
      });
};

const isError = ({ diagnostic }: Report.Located) => diagnostic.severity === "error";

const errorsProblem = (
  located: ReadonlyArray<Report.Located>,
  resolve: (file: string) => string,
): Option.Option<Problem> => {
  const errors = Array.filter(located, isError);
  return Option.map(Array.head(errors), ({ diagnostic, start }) => ({
    message: errors.length === 1 ? diagnostic.message : `${errors.length} errors in the messages`,
    frame: Report.text(errors),
    at: Option.map(
      Option.all([Option.fromUndefinedOr(diagnostic.file), Option.fromUndefinedOr(start)]),
      ([file, { line, column }]) => ({ file: resolve(file), line, column }),
    ),
  }));
};

type Stamps = Record.ReadonlyRecord<
  string,
  Option.Option<{ readonly at: number; readonly size: string }>
>;

const isModuleLoadError = Schema.is(ModuleLoadError);

const failureProblem = (error: CompileError | ConfigError): Problem => ({
  message: error.message,
  frame: "",
  at: Option.flatMap(
    Option.liftPredicate(
      Predicate.isTagged(error, "CompileError") ? error.reason : error,
      isModuleLoadError,
    ),
    ({ file, line, column }) =>
      Option.map(Option.fromUndefinedOr(line), (at) => ({ file, line: at, column: column ?? 0 })),
  ),
});

const treeOf = (state: State): FileTree => Option.getOrElse(state.files, (): FileTree => ({}));

const isInside = (directory: string, file: string) => file.startsWith(`${directory}/`);

const differences = <A>(
  before: Record.ReadonlyRecord<string, A>,
  after: Record.ReadonlyRecord<string, A>,
): ReadonlyArray<string> =>
  Array.filter(
    Array.dedupe([...Record.keys(before), ...Record.keys(after)]),
    (file) => !Equal.equals(Record.get(before, file), Record.get(after, file)),
  );

const sourcePattern = /\.(?:json|[cm]?[jt]s)$/;

/**
 * The absolute paths of what a project is made of.
 *
 * - `files`: its config, catalogs and translations, and what they import.
 * - `translations`: the directory its translations are in, once known.
 * - `catalogs`: the directories a new catalog may appear in. The project's
 *   own directory is never one of them, since a bundler writes there.
 *
 * @category models
 * @since 0.3.0
 */
export interface Inputs {
  readonly files: ReadonlyArray<string>;
  readonly translations: Option.Option<string>;
  readonly catalogs: ReadonlyArray<string>;
}

/**
 * A project that is built again as its files change. Builds run one at a time.
 *
 * @category models
 * @since 0.3.0
 */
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
  /**
   * Builds the project if a file it is made of has changed since the last
   * build, however the change came about, loading those files again.
   */
  readonly refresh: Effect.Effect<Outcome>;
  /** What the builds so far read, to watch for changes. */
  readonly inputs: Effect.Effect<Inputs>;
}

/** The directory a glob's matches are all in. */
const baseOf = (pattern: string): string => {
  const segments = String.split(pattern, "/");
  return Array.join(
    Array.takeWhile(segments.slice(0, -1), (segment) => !/[*?[\]{}()!]/.test(segment)),
    "/",
  );
};

/**
 * A file this recent when a build ends may have changed during the build. It
 * allows for file systems whose clock is coarser than the runtime's.
 */
const settling = Duration.toMillis("2 seconds");

/**
 * A session for the project `raw` describes. `importModule` runs a module of
 * the project afresh, and the modules of the project it imports with it.
 *
 * @category constructors
 * @since 0.3.0
 */
export const make = Effect.fnUntraced(function* (
  raw: Settings,
  importModule: (file: string) => Effect.Effect<Loaded>,
): Effect.fn.Return<Session, never, FileSystem.FileSystem | Path.Path> {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const cache = yield* Modules.makeCache;
  const ref = yield* Ref.make(initial);
  const oneAtATime = yield* Semaphore.make(1);
  const cwd = path.resolve(raw.root, raw.cwd);
  // Forward slashes, as bundlers name files on every platform.
  const normalize = (file: string) =>
    path.sep === "/" ? file : String.replaceAll(path.sep, "/")(file);
  const resolve = (file: string) => normalize(path.resolve(cwd, file));
  const settings: Settings = {
    ...raw,
    cwd: normalize(cwd),
    config: resolve(raw.config),
    declarations: Option.map(raw.declarations, resolve),
  };

  const config = Layer.effect(
    ProjectConfig,
    Effect.flatMap(Effect.service(ProjectConfig), (loaded) => narrow(loaded, settings)),
  ).pipe(Layer.provide(ProjectConfig.layer(settings.config)));
  const compiler = Compiler.layer({ root: settings.cwd }).pipe(
    Layer.provideMerge(config),
    Layer.provide(Modules.layer(cache, importModule)),
    Layer.provide(platform),
  );

  const writeDeclarations = (files: FileTree) =>
    Option.match(settings.declarations, {
      onNone: () => Effect.void,
      onSome: (file) => {
        const contents = VirtualModules.declarations(files);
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
    const { catalogs, translations, outDir } = yield* ProjectConfig;
    yield* Ref.update(
      ref,
      Struct.assign({
        directories: Option.some({
          translations: resolve(translations.dir),
          output: resolve(outDir),
          catalogs,
        }),
      }),
    );
    const service = yield* Compiler;
    const result = yield* settings.virtual ? service.check : service.build;
    const located = yield* service.locate(result);
    const files = Option.map(
      Array.findFirst(result.targets, (target) => target.emitted),
      (targetResult) => targetResult.files,
    );
    if (settings.virtual) {
      yield* Option.match(files, { onNone: () => Effect.void, onSome: writeDeclarations });
    }

    return {
      files,
      problem: errorsProblem(located, resolve),
      warnings: Report.text(Array.filter(located, (left) => !isError(left))),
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
  }).pipe(Effect.withSpan("Session.compile"));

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

  const matches = (root: string, pattern: string) =>
    fs.glob(pattern, { root }).pipe(
      Effect.map(Array.map((file) => normalize(path.resolve(root, file)))),
      Effect.orElseSucceed((): ReadonlyArray<string> => []),
    );

  const catalogFiles = Effect.flatMap(Ref.get(ref), ({ directories }) =>
    Effect.map(
      Effect.forEach(
        Option.match(directories, { onNone: () => [], onSome: (data) => data.catalogs }),
        (pattern) => matches(settings.cwd, pattern),
        { concurrency: 1 },
      ),
      Array.flatten,
    ),
  );

  const translationFiles = Effect.flatMap(Ref.get(ref), ({ directories }) =>
    Option.match(directories, {
      onNone: () => Effect.succeed<ReadonlyArray<string>>([]),
      onSome: ({ translations }) => matches(translations, "**/*.{json,ts}"),
    }),
  );

  /** When a file was last written and its size, or nothing if it is gone. */
  const stampOf = (file: string) =>
    fs.stat(file).pipe(
      Effect.map(({ mtime, size }) => ({
        at: Option.match(mtime, { onNone: () => 0, onSome: (time) => time.getTime() }),
        size: globalThis.String(size),
      })),
      Effect.option,
    );

  /** A stamp for each file the project is made of, as they are now. */
  const stamps = Effect.gen(function* () {
    const files = Array.dedupe([
      ...(yield* Ref.get(cache.files)),
      ...(yield* catalogFiles),
      ...(yield* translationFiles),
    ]);
    const found = yield* Effect.forEach(
      files,
      (file) => Effect.map(stampOf(file), (stamp) => [file, stamp] as const),
      { concurrency: 16 },
    );

    return Record.fromEntries(found);
  });

  const built = yield* Ref.make(Option.none<Stamps>());

  const refresh = Effect.gen(function* () {
    const last = yield* Ref.get(built);
    const now = yield* stamps;
    const state = yield* Ref.get(ref);
    const changed = Option.match(last, {
      onNone: () => Record.keys(now),
      onSome: (before) => differences(before, now),
    });
    // A project that didn't load may be waiting for a file nobody knows of.
    if (Option.isSome(last) && !state.failed && Array.isReadonlyArrayEmpty(changed)) {
      return { state, changed: [] };
    }
    yield* Effect.forEach(changed, (file) => Modules.invalidate(cache, file), {
      concurrency: 1,
      discard: true,
    });
    const started = yield* Clock.currentTimeMillis;
    const outcome = yield* build;
    // The build may have found more files. One written since it started may
    // not be the one it read, so it counts as changed the next time.
    const discovered = Record.filter(yield* stamps, (stamp, file) =>
      Record.has(now, file) ? false : !Option.exists(stamp, ({ at }) => at >= started - settling),
    );
    yield* Ref.set(built, Option.some({ ...discovered, ...now }));

    return outcome;
  });

  const inputs = Effect.gen(function* () {
    const { directories } = yield* Ref.get(ref);
    const roots = Option.match(directories, {
      onNone: () => [],
      onSome: ({ catalogs }) => Array.map(catalogs, (pattern) => resolve(baseOf(pattern))),
    });
    const parents = Array.map(yield* catalogFiles, (file) => normalize(path.dirname(file)));

    return {
      files: Array.dedupe([...(yield* Ref.get(cache.files)), ...(yield* translationFiles)]),
      translations: Option.map(directories, (data) => data.translations),
      catalogs: Array.filter(Array.dedupe([...roots, ...parents]), (directory) =>
        isInside(settings.cwd, directory),
      ),
    };
  });

  return {
    state: Ref.get(ref),
    ready: oneAtATime.withPermits(1)(ready),
    compile: oneAtATime.withPermits(1)(build),
    affects,
    invalidate: (file) => oneAtATime.withPermits(1)(Modules.invalidate(cache, file)),
    refresh: oneAtATime.withPermits(1)(refresh),
    inputs,
  };
});
