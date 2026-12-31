/**
 * The compiler: lowers a loaded project for each of the config's targets,
 * runs the targets side by side, and writes their files. Writes are
 * incremental: only changed files are written, and files a target no
 * longer emits are removed.
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import type * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";
import * as Stream from "effect/Stream";
import * as Struct from "effect/Struct";
import { type Config, ConfigError, ProjectConfig, type Target as ConfigTarget } from "../Config";
import {
  Diagnostic,
  report,
  Severities,
  type Overrides,
  TargetFailed,
  UnknownTarget,
  UnsupportedFeature,
  UnusedMessage,
} from "../Diagnostic";
import { optionalKey } from "../internal/optional";
import { ModuleLoader, ModuleLoadError } from "../ModuleLoader";
import { load, Project, TranslationFileError } from "../Project";
import * as Report from "../Report";
import { unusedMessages } from "./internal/usage";
import * as Ir from "./Ir";
import * as Lowering from "./Lowering";
import { type FileTree, isTarget, type Target } from "./Target";

/**
 * A file couldn't be written or removed.
 *
 * @category errors
 * @since 0.1.0
 */
export class OutputError extends Schema.TaggedError<
  OutputError,
  { readonly brand: unique symbol }
>()("OutputError", { file: Schema.String, details: Schema.String }) {
  /** effect-l10n's name for this error. */
  readonly code = "output-error";
  override get message(): string {
    return `${this.file}: ${this.details}`;
  }
}

/**
 * The file watcher failed or stopped unexpectedly.
 *
 * @category errors
 * @since 0.1.0
 */
export class WatchError extends Schema.TaggedError<WatchError, { readonly brand: unique symbol }>()(
  "WatchError",
  { root: Schema.String, details: Schema.String },
) {
  /** effect-l10n's name for this error. */
  readonly code = "watch-error";
  override get message(): string {
    const hint = this.details.includes("ENOSPC")
      ? "; raise fs.inotify.max_user_watches and try again"
      : "";
    return `${this.root}: ${this.details}${hint}`;
  }
}

/**
 * A build failed: the project didn't load, its output couldn't be
 * written, or its watcher failed. Findings about messages are diagnostics,
 * not this.
 *
 * @category errors
 * @since 0.1.0
 */
export class CompileError extends Schema.TaggedError<
  CompileError,
  { readonly brand: unique symbol }
>()("CompileError", {
  reason: Schema.Union([
    ConfigError,
    ModuleLoadError,
    TranslationFileError,
    OutputError,
    WatchError,
  ]),
}) {
  override get message(): string {
    return this.reason.message;
  }
}

const files = Schema.Array(Schema.String);

/**
 * One target's output: its files, relative to `directory` (itself relative
 * to the root), its findings, and, after a build, which files were written
 * and removed.
 *
 * @category models
 * @since 0.1.0
 */
export class TargetResult extends Schema.Class<TargetResult, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-l10n/compiler/TargetResult",
)({
  target: Schema.String,
  directory: Schema.String,
  files: Schema.Record(Schema.String, Schema.String),
  diagnostics: Schema.Array(Diagnostic),
  /** Whether the target emitted; a failed one's previous files are kept. */
  emitted: Schema.Boolean,
  written: files,
  removed: files,
}) {}

/**
 * A build's result: the project's findings and each target's output.
 *
 * @category models
 * @since 0.1.0
 */
export class BuildResult extends Schema.Class<BuildResult, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-l10n/compiler/BuildResult",
)({
  /** The project that was compiled. */
  project: Project,
  targets: Schema.Array(TargetResult),
}) {
  /** The project's findings. */
  get diagnostics(): ReadonlyArray<Diagnostic> {
    return this.project.diagnostics;
  }
  /** Every finding: the project's, then each target's. */
  get all(): ReadonlyArray<Diagnostic> {
    return [...this.diagnostics, ...Array.flatMap(this.targets, (target) => target.diagnostics)];
  }
  /** Whether no finding is an error. */
  get ok(): boolean {
    return !Array.some(this.all, (diagnostic) => diagnostic.severity === "error");
  }
}

/**
 * The compiler service. Its dependencies are resolved when its layer is
 * built, so none of its operations need services.
 *
 * - `compile`: a loaded project's output, without writing it.
 * - `check`: loads the project and compiles it, without writing anything,
 *   and looks for unused messages in the config's `usedIn`.
 * - `build`: loads the project, compiles it, and writes the output.
 * - `changes`: an element once it is watching, then one after each burst of
 *   changes under the root (debounced), ignoring the output directory. It
 *   runs until interrupted; a watcher failure or unexpected end fails it.
 * - `watch`: builds on each of `changes`, in this process; a failed build is
 *   a failed `Result`, and the next change builds again. An edited module is
 *   imported again, but the modules it imports are not, so a build that must
 *   see those runs in a process of its own, as the CLI's `watch` does.
 * - `locate`: a build's findings, placed in their files for the renderers
 *   of `Report`.
 *
 * @category services
 * @since 0.1.0
 */
export class Compiler extends Context.Service<
  Compiler,
  {
    readonly compile: (project: Project) => Effect.Effect<BuildResult>;
    readonly check: Effect.Effect<BuildResult, CompileError>;
    readonly build: Effect.Effect<BuildResult, CompileError>;
    readonly changes: Stream.Stream<undefined, CompileError>;
    readonly watch: Stream.Stream<Result.Result<BuildResult, CompileError>, CompileError>;
    readonly locate: (result: BuildResult) => Effect.Effect<ReadonlyArray<Report.Located>>;
  }
>()("@thomasfosterau/effect-l10n/compiler/Compiler") {
  /**
   * The compiler for the project whose catalogs and translations are
   * relative to `root`. `debounce` is how long watch mode waits after a
   * change, 100 milliseconds by default.
   */
  static readonly layer = (
    options: { readonly root?: string; readonly debounce?: Duration.Input } = {},
  ): Layer.Layer<
    Compiler,
    never,
    ProjectConfig | ModuleLoader | FileSystem.FileSystem | Path.Path
  > => Layer.effect(Compiler, make(options));

  /**
   * The compiler for the project at `options.cwd`, with its config loaded
   * from `options.config` and `options`' overrides applied. It fails with a
   * `ConfigError` when the config can't be loaded or names no such target.
   */
  static readonly layerFromConfig = (
    options: ProjectOptions = {},
  ): Layer.Layer<Compiler, ConfigError, ModuleLoader | FileSystem.FileSystem | Path.Path> =>
    Compiler.layer(
      options.debounce === undefined
        ? { root: options.cwd ?? "." }
        : { root: options.cwd ?? ".", debounce: options.debounce },
    ).pipe(Layer.provide(configLayer(options)));
}

/**
 * Where a project is and how to compile it.
 *
 * - `cwd`: the project root, the current directory by default.
 * - `config`: the config file, `effect-l10n.config.ts` in `cwd` by default.
 * - `outDir`: overrides the config's `outDir`.
 * - `targets`: builds only the config's targets with these names, without
 *   looking for unused messages, which another target's code may use.
 * - `debounce`: how long watch mode waits after a change.
 *
 * @category models
 * @since 0.1.0
 */
export interface ProjectOptions {
  readonly cwd?: string;
  readonly config?: string;
  readonly outDir?: string;
  readonly targets?: ReadonlyArray<string>;
  readonly debounce?: Duration.Input;
}

/** The config with `options`' overrides applied. */
const override = (
  config: Config,
  file: string,
  options: ProjectOptions,
): Effect.Effect<Config, ConfigError> => {
  const { outDir, targets } = options;
  const withOutDir = outDir === undefined ? config : { ...config, outDir };
  if (targets === undefined) return Effect.succeed(withOutDir);
  const names = Array.map(config.targets, (target) => target.target);
  return Option.match(
    Array.findFirst(targets, (name) => !Array.contains(names, name)),
    {
      onSome: (name) =>
        Effect.fail(
          new ConfigError({
            file,
            details: `there is no target named ${name}; the config has ${Array.isArrayEmpty(names) ? "none" : Array.join(names, ", ")}`,
          }),
        ),
      onNone: () =>
        Effect.succeed({
          ...withOutDir,
          usedIn: [],
          targets: Array.filter(config.targets, (target) => Array.contains(targets, target.target)),
        }),
    },
  );
};

const configLayer = (options: ProjectOptions) =>
  Layer.unwrap(
    Effect.map(Effect.service(Path.Path), (path) => {
      const cwd = path.resolve(options.cwd ?? ".");
      const file = path.resolve(cwd, options.config ?? "effect-l10n.config.ts");
      return Layer.effect(
        ProjectConfig,
        Effect.flatMap(Effect.service(ProjectConfig), (config) => override(config, file, options)),
      ).pipe(Layer.provide(ProjectConfig.layer(file)));
    }),
  );

/** Where a manifest of a target's files lives, inside its directory. */
const manifestFile = ".effect-l10n-manifest.json";

const Manifest = Schema.fromJsonString(files);

const absolutePathPattern = /^(?:[\\/]|[A-Za-z]:)/;
const parentSegmentPattern = /(?:^|[\\/])\.\.(?:[\\/]|$)/;

const formatter = SchemaIssue.makeFormatterDefault();

type Lowered = readonly [Lowering.Message, ReadonlyArray<Diagnostic>];

/** What a lowered message depends on: the capabilities and the IR message. */
const CacheKey = Schema.fromJsonString(
  Schema.toCodecJson(Schema.Tuple([Lowering.Capabilities, Ir.Message])),
);

const outputError = (file: string) => (error: { readonly message: string }) =>
  new CompileError({ reason: new OutputError({ file, details: error.message }) });

const make = Effect.fnUntraced(function* (options: {
  readonly root?: string;
  readonly debounce?: Duration.Input;
}) {
  const config = yield* ProjectConfig;
  const loader = yield* ModuleLoader;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const severities = yield* Severities;
  const root = path.resolve(options.root ?? ".");
  const overrides: Overrides = { ...severities, ...config.severities };
  // Each target's lowered messages by what they depend on, kept from one
  // build to the next; a build keeps only the entries it used.
  const cache = yield* Ref.make(HashMap.empty<string, HashMap.HashMap<string, Lowered>>());

  const lowerAll = (ir: Ir.Project, target: Target) =>
    Ref.modify(cache, (targets) => {
      const previous = Option.getOrElse(HashMap.get(targets, target.name), () =>
        HashMap.empty<string, Lowered>(),
      );
      const entries = Array.map(ir.messages, (message): readonly [string, Lowered] => {
        const key = Schema.encodeSync(CacheKey)([target.capabilities, message]);
        return [
          key,
          Option.getOrElse(HashMap.get(previous, key), () =>
            Lowering.lowerMessage(message, target, overrides),
          ),
        ];
      });
      return [
        Array.map(entries, ([, lowered]) => lowered),
        HashMap.set(targets, target.name, HashMap.fromIterable(entries)),
      ] as const;
    });

  const targetResult = (
    entry: ConfigTarget,
    fields: { files?: FileTree; diagnostics: ReadonlyArray<Diagnostic> },
  ) =>
    new TargetResult({
      target: entry.target,
      directory: path.join(config.outDir, entry.target),
      files: fields.files ?? {},
      diagnostics: fields.diagnostics,
      emitted: fields.files !== undefined,
      written: [],
      removed: [],
    });
  const failed = (entry: ConfigTarget, reason: TargetFailed | UnknownTarget) =>
    targetResult(entry, { diagnostics: Option.toArray(report(overrides, "error", reason)) });

  // A target that fails to emit fails only its own result.
  const runTarget = Effect.fn("Compiler.runTarget")(
    function* (ir: Ir.Project, entry: ConfigTarget) {
      yield* Effect.annotateCurrentSpan("target", entry.target);
      const plugin = entry.plugin;
      if (!isTarget(plugin)) return failed(entry, new UnknownTarget({ target: entry.target }));
      const decoded = yield* Schema.decodeUnknownEffect(plugin.options)(entry.options).pipe(
        Effect.mapError((error) => formatter(error.issue)),
      );
      const lowered = yield* lowerAll(ir, plugin);
      const project = Lowering.project(
        ir,
        plugin.name,
        Array.map(lowered, ([message]) => message),
      );
      const emitted = yield* plugin
        .emit(project, decoded)
        .pipe(Effect.mapError((error) => error.details));

      const checked = Array.flatMap(lowered, ([message]) =>
        Array.flatMap(plugin.check?.(message, decoded) ?? [], ({ locale, feature }) =>
          Option.toArray(
            report(overrides, "error", new UnsupportedFeature({ target: plugin.name, feature }), {
              messageId: message.id,
              locale,
              ...optionalKey("file", Option.fromUndefinedOr(message.file)),
            }),
          ),
        ),
      );
      return targetResult(entry, {
        files: emitted,
        diagnostics: [...Array.flatMap(lowered, ([, diagnostics]) => diagnostics), ...checked],
      });
    },
    (effect, _ir, entry) =>
      effect.pipe(
        Effect.match({
          onFailure: (details) =>
            failed(entry, new TargetFailed({ target: entry.target, details })),
          onSuccess: (done) => done,
        }),
      ),
  );

  const compile = Effect.fn("Compiler.compile")(function* (project: Project) {
    const ir = Ir.fromProject(project);
    const targets = yield* Effect.forEach(config.targets, (entry) => runTarget(ir, entry), {
      concurrency: "unbounded",
    });

    return new BuildResult({ project, targets });
  });

  const write = Effect.fn("Compiler.write")(function* (target: TargetResult) {
    const directory = path.resolve(root, target.directory);
    const manifestPath = path.join(directory, manifestFile);
    const resolveManifestEntry = (file: string) => {
      const full = path.resolve(directory, file);
      return absolutePathPattern.test(file) ||
        parentSegmentPattern.test(file) ||
        !full.startsWith(`${directory}${path.sep}`)
        ? Effect.fail(
            outputError(file)({
              message: "must be a relative path inside the target's directory",
            }),
          )
        : Effect.succeed(full);
    };
    const previous = (yield* fs.exists(manifestPath).pipe(Effect.orElseSucceed(() => false)))
      ? yield* fs.readFileString(manifestPath).pipe(
          Effect.flatMap(Schema.decodeEffect(Manifest)),
          Effect.orElseSucceed((): ReadonlyArray<string> => []),
        )
      : [];
    const current = Array.sort(Record.keys(target.files), Order.String);
    const removed = Array.filter(previous, (file) => !Array.contains(current, file));
    const removedPaths = yield* Effect.forEach(
      removed,
      (file) => Effect.map(resolveManifestEntry(file), (full) => [file, full] as const),
      { concurrency: 8 },
    );
    const written = yield* Effect.filter(
      current,
      (file) => {
        const full = path.resolve(directory, file);
        const contents = target.files[file] ?? "";
        if (!full.startsWith(`${directory}${path.sep}`)) {
          return Effect.fail(outputError(file)({ message: "is outside the target's directory" }));
        }
        return fs.readFileString(full).pipe(
          Effect.option,
          Effect.flatMap((existing) =>
            Option.contains(existing, contents)
              ? Effect.succeed(false)
              : fs
                  .makeDirectory(path.dirname(full), { recursive: true })
                  .pipe(Effect.andThen(fs.writeFileString(full, contents)), Effect.as(true)),
          ),
          Effect.mapError(outputError(file)),
        );
      },
      { concurrency: 8 },
    );
    yield* Effect.forEach(
      removedPaths,
      ([file, full]) => fs.remove(full, { force: true }).pipe(Effect.mapError(outputError(file))),
      { concurrency: 8, discard: true },
    );
    const manifest = yield* Schema.encodeEffect(Manifest)(current).pipe(
      Effect.mapError(outputError(manifestFile)),
    );
    if (
      !Array.isArrayEmpty(written) ||
      !Array.isArrayEmpty(removed) ||
      previous.length !== current.length
    ) {
      yield* fs
        .makeDirectory(directory, { recursive: true })
        .pipe(
          Effect.andThen(fs.writeFileString(manifestPath, `${manifest}\n`)),
          Effect.mapError(outputError(manifestFile)),
        );
    }

    return new TargetResult({
      target: target.target,
      directory: target.directory,
      files: target.files,
      diagnostics: target.diagnostics,
      emitted: target.emitted,
      written,
      removed,
    });
  });

  const output = path.resolve(root, config.outDir);

  const loadProject = load(root).pipe(
    Effect.provideService(ProjectConfig, config),
    Effect.provideService(ModuleLoader, loader),
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, path),
    Effect.mapError((reason) => new CompileError({ reason })),
  );

  const list = (pattern: string) =>
    Effect.map(
      fs.glob(pattern, { root, exclude: ["**/node_modules/**", "**/*.d.ts"] }),
      Array.map((file) => path.resolve(root, file)),
    );
  const listAll = (patterns: ReadonlyArray<string>) =>
    Effect.map(Effect.forEach(patterns, list, { concurrency: 1 }), Array.flatten);

  /** The app's code: what `usedIn` matches, less the catalogs, output and declarations. */
  const readUsedIn = Effect.fnUntraced(
    function* () {
      const catalogs = yield* listAll(config.catalogs);
      const matched = Array.dedupe(yield* listAll(config.usedIn));
      const code = Array.filter(
        Array.difference(matched, catalogs),
        (file) => !file.startsWith(`${output}${path.sep}`),
      );
      return yield* Effect.forEach(code, (file) => fs.readFileString(file), { concurrency: 8 });
    },
    Effect.mapError((error) => new ConfigError({ details: `usedIn: ${error.message}` })),
    Effect.filterOrFail(
      Array.isReadonlyArrayNonEmpty,
      () => new ConfigError({ details: "usedIn matches no files" }),
    ),
    Effect.mapError((reason) => new CompileError({ reason })),
  );

  /** What each target's code calls a message, if every target can say. */
  const accessors = Option.all(
    Array.map(config.targets, ({ options: encoded, plugin }) => {
      if (!isTarget(plugin) || plugin.accessors === undefined) return Option.none();
      const { accessors: of } = plugin;
      return Option.map(
        Schema.decodeUnknownOption(plugin.options)(encoded),
        (decoded) => (id: string) => of(id, decoded),
      );
    }),
  );

  const withUnused = Effect.fn("Compiler.withUnused")(function* (project: Project) {
    if (
      Array.isReadonlyArrayEmpty(config.usedIn) ||
      Option.isNone(accessors) ||
      overrides["unused-message"] === "off"
    ) {
      return project;
    }
    const unused = unusedMessages(yield* readUsedIn(), project.messages, ({ id }) =>
      Array.flatMap(accessors.value, (of) => of(id)),
    );

    const found = Array.flatMap(unused, ({ id, file }) =>
      Option.toArray(
        report(overrides, "warning", new UnusedMessage({}), {
          messageId: id,
          ...optionalKey("file", Option.fromUndefinedOr(file)),
        }),
      ),
    );
    return new Project(Struct.assign(project, { diagnostics: [...project.diagnostics, ...found] }));
  });

  const check = loadProject.pipe(
    Effect.flatMap(withUnused),
    Effect.flatMap(compile),
    Effect.withSpan("Compiler.check"),
  );

  const build = Effect.gen(function* () {
    const result = yield* Effect.flatMap(loadProject, compile);
    const targets = yield* Effect.forEach(
      result.targets,
      (target) => (target.emitted ? write(target) : Effect.succeed(target)),
      { concurrency: 1 },
    );

    return new BuildResult({ project: result.project, targets });
  }).pipe(Effect.withSpan("Compiler.build"));

  const ignored = (file: string) => {
    const full = path.resolve(root, file);
    return (
      full === output ||
      full.startsWith(`${output}${path.sep}`) ||
      full.includes(`${path.sep}node_modules${path.sep}`)
    );
  };
  const watchError = (details: string) =>
    new CompileError({ reason: new WatchError({ root, details }) });
  const changes: Stream.Stream<undefined, CompileError> = Stream.callback<undefined, CompileError>(
    (queue) =>
      Effect.gen(function* () {
        const events = fs
          .watch(root, {
            recursive: true,
            onReady: () => {
              Queue.offerUnsafe(queue, undefined);
            },
          })
          .pipe(
            Stream.filter((event) => !ignored(event.path)),
            Stream.debounce(options.debounce ?? Duration.millis(100)),
            Stream.map(() => undefined),
            Stream.mapError((error) => watchError(error.message)),
          );
        yield* events.pipe(
          Stream.runForEach((event) => Queue.offer(queue, event)),
          Effect.onExit((exit) =>
            Exit.isSuccess(exit)
              ? Effect.asVoid(Queue.end(queue))
              : Effect.asVoid(Queue.failCause(queue, exit.cause)),
          ),
          Effect.forkScoped,
        );
      }),
  ).pipe(
    Stream.concat(
      Stream.fail(watchError("Stopped watching; the file watcher ended unexpectedly.")),
    ),
  );
  const watch = Stream.mapEffect(changes, () => Effect.result(build));

  const locate = (result: BuildResult) =>
    Report.locateAll(result.project, result.all, root).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
    );

  return { compile, check, build, changes, watch, locate };
});
