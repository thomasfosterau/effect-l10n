/**
 * The `effect-l10n` command line, built on `effect/cli`: `init`, `compile`,
 * `watch` and `validate`, over the compiler, `translate`, over the config's
 * translator, `review`, `status`, which counts translations, `sync`,
 * `export`, `import` and `migrate`. `run` needs the platform's services and a
 * `ModuleLoader`; `bin.ts` provides Node's.
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Context from "effect/Context";
import * as Flag from "effect/cli/Flag";
import * as Prompt from "effect/cli/Prompt";
import * as TerminalCapabilities from "effect/cli/TerminalCapabilities";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as MutableHashSet from "effect/MutableHashSet";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as References from "effect/References";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as Types from "effect/Types";
import * as String from "effect/String";
import { Compiler, type ProjectOptions } from "../compiler/Compiler";
import { ConfigError, ProjectConfig } from "../Config";
import { optionalKey } from "../internal/optional";
import { inModule } from "../internal/projectSources";
import * as Coverage from "../Coverage";
import * as Project from "../Project";
import * as Report from "../Report";
import * as Translator from "../Translator";
import * as Documents from "./Documents";
import * as Flat from "./Flat";
import * as Init from "./Init";
import * as Migrate from "./Migrate";
import * as Output from "./Output";
import packageJson from "../../package.json" with { type: "json" };

/**
 * The CLI's version, as `--version` prints it.
 *
 * @category constants
 * @since 0.1.0
 */
export const version: string = packageJson.version;

const shared = {
  cwd: Flag.String("cwd").pipe(
    Flag.withDescription("The project root (default: the current directory)"),
    Flag.withDefault("."),
  ),
  config: Flag.String("config").pipe(
    Flag.withAlias("c"),
    Flag.withDescription("The config file, relative to --cwd (default: effect-l10n.config.ts)"),
    Flag.optional,
  ),
  format: Flag.Literals("format", ["pretty", "json", "github"]).pipe(
    Flag.withDescription(
      "How to print diagnostics: pretty code frames, a JSON array, or GitHub Actions annotations",
    ),
    Flag.withDefault("pretty"),
  ),
};

const root = Command.make("effect-l10n").pipe(
  Command.withSharedFlags(shared),
  Command.withDescription(
    "Compile MessageFormat 2 messages, authored in TypeScript, to each platform's native format",
  ),
);

const targetFlag = Flag.String("target").pipe(
  Flag.withAlias("t"),
  Flag.withDescription("Only this target, by name; repeat for more (default: every target)"),
  Flag.atLeast(0),
);

const outDirFlag = Flag.String("out-dir").pipe(
  Flag.withDescription("Write output here instead of the config's outDir"),
  Flag.optional,
);

/**
 * Runs `f` with the compiler for the shared flags and a command's own,
 * built for the command and released after it.
 */
const withCompiler = <A, E, R>(
  options: {
    readonly cwd: string;
    readonly config: Option.Option<string>;
    readonly targets: ReadonlyArray<string>;
    readonly outDir?: Option.Option<string>;
  },
  transform: (compiler: (typeof Compiler)["Service"]) => Effect.Effect<A, E, R>,
) => {
  const compilerOptions: Types.Mutable<ProjectOptions> = { cwd: options.cwd };
  if (Option.isSome(options.config)) compilerOptions.config = options.config.value;
  if (Array.isReadonlyArrayNonEmpty(options.targets)) compilerOptions.targets = options.targets;
  if (options.outDir !== undefined && Option.isSome(options.outDir)) {
    compilerOptions.outDir = options.outDir.value;
  }
  return Effect.scoped(
    Effect.flatMap(Layer.build(Compiler.layerFromConfig(compilerOptions)), (context) =>
      transform(Context.get(context, Compiler)),
    ),
  );
};

const compile = Command.make(
  "compile",
  { targets: targetFlag, outDir: outDirFlag },
  Effect.fn("Cli.compile")(function* ({ targets, outDir }) {
    const flags = yield* root;
    return yield* withCompiler({ ...flags, targets, outDir }, (service) =>
      Effect.gen(function* () {
        const result = yield* service.build;
        yield* Output.present(flags.format, result, yield* service.locate(result), true);
      }),
    );
  }),
).pipe(
  Command.withDescription("Build the project once and write each target's files"),
  Command.withExamples([
    { command: "effect-l10n compile", description: "Build every target in the config" },
    { command: "effect-l10n compile --target web", description: "Build only the web target" },
  ]),
);

const validate = Command.make(
  "validate",
  { targets: targetFlag },
  Effect.fn("Cli.validate")(function* ({ targets }) {
    const flags = yield* root;
    return yield* withCompiler({ ...flags, targets }, (service) =>
      Effect.gen(function* () {
        const result = yield* service.check;
        yield* Output.present(flags.format, result, yield* service.locate(result), false);
      }),
    );
  }),
).pipe(
  Command.withDescription(
    "Check the project without writing anything; exits with 1 if any finding is an error",
  ),
  Command.withExamples([
    {
      command: "effect-l10n validate --format github",
      description: "Annotate a pull request's files from GitHub Actions",
    },
  ]),
);

/**
 * The command that starts this CLI, which `watch` runs each build with: a
 * process of its own imports every module afresh, whatever imports it, and
 * takes its memory with it. Without one, `watch` builds in this process,
 * which sees an edit only to a module it loads directly.
 *
 * @category services
 * @since 0.3.0
 */
export const Executable = Context.Reference<
  Option.Option<{ readonly command: string; readonly args: ReadonlyArray<string> }>
>("@thomasfosterau/effect-l10n/cli/Executable", { defaultValue: () => Option.none() });

/** One build of `watch`, in this process, printed as `compile` prints it. */
const buildHere = (format: Output.Format, service: (typeof Compiler)["Service"]) =>
  Effect.result(service.build).pipe(
    Effect.flatMap(
      Result.match({
        onFailure: (error) => Effect.logError(error.message),
        onSuccess: (result) =>
          Effect.flatMap(service.locate(result), (located) =>
            Output.present(format, result, located, true),
          ).pipe(
            Effect.catchTag("ProblemsFound", () => Effect.void),
            Effect.tapError(Effect.logError),
          ),
      }),
    ),
  );

const watch = Command.make(
  "watch",
  { targets: targetFlag, outDir: outDirFlag },
  Effect.fn("Cli.watch")(function* ({ targets, outDir }) {
    const flags = yield* root;
    const executable = yield* Executable;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const logLevel = yield* References.MinimumLogLevel;
    const args = [
      "--cwd",
      flags.cwd,
      "--format",
      flags.format,
      "--log-level",
      String.toLowerCase(logLevel),
      ...Option.match(flags.config, { onNone: () => [], onSome: (file) => ["--config", file] }),
      "compile",
      ...Array.flatMap(targets, (target) => ["--target", target]),
      ...Option.match(outDir, { onNone: () => [], onSome: (dir) => ["--out-dir", dir] }),
    ];
    return yield* withCompiler({ ...flags, targets, outDir }, (service) => {
      const build = Option.match(executable, {
        onNone: () => buildHere(flags.format, service),
        // It has printed its findings, so its exit code has nothing to add.
        onSome: ({ command, args: prefix }) =>
          spawner.exitCode(
            ChildProcess.make(command, [...prefix, ...args], {
              stdin: "ignore",
              stdout: "inherit",
              stderr: "inherit",
            }),
          ),
      });
      return service.changes.pipe(
        Stream.runForEach(() =>
          Effect.andThen(build, Effect.logInfo("Watching for changes; press Ctrl+C to stop.")),
        ),
        Effect.onInterrupt(() => Effect.logInfo("Stopped watching.")),
      );
    });
  }),
).pipe(
  Command.withDescription(
    "Build, then build again whenever a catalog or translation changes, until interrupted",
  ),
);

const translate = Command.make(
  "translate",
  {
    locales: Flag.String("locale").pipe(
      Flag.withDescription("Only this locale; repeat for more (default: every served locale)"),
      Flag.atLeast(0),
    ),
    dryRun: Flag.Boolean("dry-run").pipe(
      Flag.withDescription("Ask the translator and check its drafts, but write nothing"),
      Flag.withDefault(false),
    ),
    concurrency: Flag.Int("concurrency").pipe(
      Flag.withDescription("The most requests to have in flight at once"),
      Flag.withSchema(Schema.Int.check(Schema.isGreaterThan(0))),
      Flag.withDefault(4),
    ),
  },
  Effect.fn("Cli.translate")(function* ({ locales, dryRun, concurrency }) {
    const flags = yield* root;
    const path = yield* Path.Path;
    const cwd = path.resolve(flags.cwd);
    const file = path.resolve(
      cwd,
      Option.getOrElse(flags.config, () => "effect-l10n.config.ts"),
    );
    const config = yield* ProjectConfig.load(file);
    if (config.translator === undefined) {
      return yield* new ConfigError({
        file,
        details: "translate needs a translator; add one as the config's translator",
      });
    }
    const project = yield* Project.load(cwd).pipe(Effect.provideService(ProjectConfig, config));
    const options: Types.Mutable<Translator.FillOptions> = { concurrency };
    if (Array.isReadonlyArrayNonEmpty(locales)) options.locales = locales;
    if (config.instructions !== undefined) options.instructions = config.instructions;
    const dir = path.join(cwd, config.translations.dir);
    const written = MutableHashSet.empty<string>();
    // Each draft is saved as it arrives, whole, so stopping loses none that was received.
    const filled = yield* Translator.fillStream(project, options).pipe(
      Stream.tap(({ drafts }) =>
        dryRun
          ? Effect.void
          : Translator.save(drafts, dir).pipe(
              Effect.map(Array.forEach((name) => MutableHashSet.add(written, name))),
              Effect.uninterruptible,
            ),
      ),
      Stream.runCollect,
      Effect.map((results) => ({
        drafts: Array.flatMap(results, (result) => result.drafts),
        diagnostics: Array.flatMap(results, (result) => result.diagnostics),
      })),
      Effect.provideService(Translator.Translator, config.translator),
    );
    const files = MutableHashSet.size(written);
    yield* Output.print(flags.format, yield* Report.locateAll(project, filled.diagnostics, cwd));
    const errors = Array.filter(
      filled.diagnostics,
      (diagnostic) => diagnostic.severity === "error",
    ).length;
    const summary = `Drafted ${filled.drafts.length} translation${filled.drafts.length === 1 ? "" : "s"}${
      dryRun ? " (dry run)" : `, ${files} file${files === 1 ? "" : "s"} written`
    }; ${errors} rejected or failed.`;
    yield* errors > 0 ? Effect.logWarning(summary) : Effect.logInfo(summary);
    return yield* errors > 0
      ? Effect.fail(
          new Output.ProblemsFound({ errors, warnings: filled.diagnostics.length - errors }),
        )
      : Effect.void;
  }),
).pipe(
  Command.withDescription(
    "Draft every missing or stale translation with the config's translator, as state new for review",
  ),
  Command.withExamples([
    { command: "effect-l10n translate", description: "Fill every served locale" },
    {
      command: "effect-l10n translate --locale es-419 --dry-run",
      description: "See what one locale would get, writing nothing",
    },
  ]),
);

const count = (total: number, noun: string): string => `${total} ${noun}${total === 1 ? "" : "s"}`;

/** The project the shared flags name, and its config and directories. */
const loadProject = Effect.fn("Cli.loadProject")(function* () {
  const flags = yield* root;
  const path = yield* Path.Path;
  const cwd = path.resolve(flags.cwd);
  const config = yield* ProjectConfig.load(
    path.resolve(
      cwd,
      Option.getOrElse(flags.config, () => "effect-l10n.config.ts"),
    ),
  );
  const project = yield* Project.load(cwd).pipe(Effect.provideService(ProjectConfig, config));

  return { flags, cwd, config, project, dir: path.join(cwd, config.translations.dir) };
});

const logNotes = (notes: ReadonlyArray<Migrate.Note>) =>
  Effect.forEach(
    notes,
    ({ severity, file, details }) =>
      severity === "error"
        ? Effect.logError(`${file}: ${details}`)
        : Effect.logWarning(`${file}: ${details}`),
    { concurrency: 1, discard: true },
  );

/**
 * `review` was asked for nothing in particular, or for something no JSON
 * translation is.
 */
class NothingToReview extends Schema.TaggedError<
  NothingToReview,
  { readonly brand: unique symbol }
>()("NothingToReview", { details: Schema.String }) {
  override get message(): string {
    return this.details;
  }
}

/** A repeatable flag's values, if it was given. */
const given = (values: ReadonlyArray<string>) =>
  Option.liftPredicate(values, Array.isReadonlyArrayNonEmpty);

const review = Command.make(
  "review",
  {
    by: Flag.String("by").pipe(
      Flag.withDescription("Who reviewed them, as the project names people"),
      Flag.withSchema(Schema.String.check(Schema.isNonEmpty())),
    ),
    messageIds: Flag.String("message").pipe(
      Flag.withAlias("m"),
      Flag.withDescription("Only this message, by ID; repeat for more"),
      Flag.atLeast(0),
    ),
    locales: Flag.String("locale").pipe(
      Flag.withDescription("Only this locale; repeat for more"),
      Flag.atLeast(0),
    ),
    files: Flag.String("file").pipe(
      Flag.withDescription(
        "Only this translation file, relative to the translations directory; repeat for more",
      ),
      Flag.atLeast(0),
    ),
    all: Flag.Boolean("all").pipe(
      Flag.withDescription("Every translation in the project, when nothing narrows it"),
      Flag.withDefault(false),
    ),
  },
  Effect.fn("Cli.review")(function* ({ by, messageIds, locales, files, all }) {
    if (!all && Array.every([messageIds, locales, files], Array.isReadonlyArrayEmpty)) {
      return yield* new NothingToReview({
        details: "say what was reviewed with --message, --locale or --file, or pass --all",
      });
    }
    const { flags, cwd, project, dir } = yield* loadProject();
    const { matched, reviewed, diagnostics } = yield* Translator.review(project, {
      by,
      ...optionalKey("messageIds", given(messageIds)),
      ...optionalKey("locales", given(locales)),
      ...optionalKey("files", given(files)),
    });
    const unmatched = [
      ...Array.map(
        Array.difference(
          messageIds,
          Array.map(matched, (translation) => translation.messageId),
        ),
        (id) => `--message ${id}`,
      ),
      ...Array.map(
        Array.difference(
          locales,
          Array.map(matched, (translation) => translation.locale),
        ),
        (locale) => `--locale ${locale}`,
      ),
      ...Array.map(
        Array.difference(
          files,
          Array.getSomes(
            Array.map(matched, (translation) => Option.fromUndefinedOr(translation.file)),
          ),
        ),
        (file) => `--file ${file}`,
      ),
    ];
    if (Array.isReadonlyArrayNonEmpty(unmatched)) {
      return yield* new NothingToReview({
        details: `no JSON translation matches ${Array.join(unmatched, ", ")}`,
      });
    }
    const written = yield* Translator.save(reviewed, dir);
    yield* Output.print(flags.format, yield* Report.locateAll(project, diagnostics, cwd));
    const errors = diagnostics.length;
    const summary = `Recorded ${by}'s review of ${reviewed.length} translation${reviewed.length === 1 ? "" : "s"}, ${written.length} file${written.length === 1 ? "" : "s"} written; ${errors} error${errors === 1 ? "" : "s"}.`;
    yield* errors > 0 ? Effect.logWarning(summary) : Effect.logInfo(summary);
    return yield* errors > 0
      ? Effect.fail(new Output.ProblemsFound({ errors, warnings: 0 }))
      : Effect.void;
  }),
).pipe(
  Command.withDescription(
    "Record that a person has reviewed translations as they are, so that they can ship",
  ),
  Command.withExamples([
    {
      command: "effect-l10n review --by ana --locale de --message checkout.terms",
      description: "Record the review of one message in German",
    },
    { command: "effect-l10n review --by ana --file de.json", description: "Of a whole file" },
  ]),
);

/**
 * `status --threshold` found locales with less coverage than it asks for.
 *
 * @category errors
 * @since 0.3.0
 */
export class BelowThreshold extends Schema.TaggedError<
  BelowThreshold,
  { readonly brand: unique symbol }
>()("BelowThreshold", { threshold: Schema.Finite, locales: Schema.Array(Schema.String) }) {
  override get message(): string {
    return `Below ${this.threshold}% coverage: ${Array.join(this.locales, ", ")}.`;
  }
}

const status = Command.make(
  "status",
  {
    locales: Flag.String("locale").pipe(
      Flag.withDescription("Only this locale; repeat for more (default: every served locale)"),
      Flag.atLeast(0),
    ),
    threshold: Flag.Finite("threshold").pipe(
      Flag.withDescription("Exit with 1 if a locale's coverage is below this percentage"),
      Flag.withSchema(Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 100 }))),
      Flag.withDefault(0),
    ),
  },
  Effect.fn("Cli.status")(function* ({ locales, threshold }) {
    const flags = yield* root;
    const path = yield* Path.Path;
    const cwd = path.resolve(flags.cwd);
    const file = path.resolve(
      cwd,
      Option.getOrElse(flags.config, () => "effect-l10n.config.ts"),
    );
    const config = yield* ProjectConfig.load(file);
    const served = Array.filter(config.locales, (locale) => locale !== config.sourceLocale);
    const unknown = Array.filter(
      locales,
      (locale) => !Array.some(served, (each) => each === locale),
    );
    if (Array.isReadonlyArrayNonEmpty(unknown)) {
      return yield* new ConfigError({
        file,
        details: `locales doesn't have ${Array.join(unknown, ", ")} to translate into`,
      });
    }
    const project = yield* Project.load(cwd).pipe(Effect.provideService(ProjectConfig, config));
    const coverage = Coverage.make(
      project,
      Array.isReadonlyArrayNonEmpty(locales) ? locales : served,
    );
    yield* Output.printCoverage(flags.format, coverage);
    const below = Array.filter(coverage, (each) => each.percent < threshold);
    return yield* Array.isReadonlyArrayNonEmpty(below)
      ? Effect.fail(
          new BelowThreshold({ threshold, locales: Array.map(below, (each) => each.locale) }),
        )
      : Effect.void;
  }),
).pipe(
  Command.withDescription("Count each locale's translations: current, new, stale and missing"),
  Command.withExamples([
    { command: "effect-l10n status", description: "Show every locale's coverage" },
    {
      command: "effect-l10n status --locale de --threshold 95",
      description: "Fail in CI when German falls below 95%",
    },
  ]),
);

const localesFlag = Flag.String("locales").pipe(
  Flag.withAlias("l"),
  Flag.withDescription("Every locale, comma-separated (default: the source locale)"),
  Flag.optional,
);

const init = Command.make(
  "init",
  {
    sourceLocale: Flag.String("source-locale").pipe(
      Flag.withDescription("The locale messages are written in"),
      Flag.withDefault("en"),
    ),
    locales: localesFlag,
    targets: Flag.Literals("target", Init.TargetName.literals).pipe(
      Flag.withAlias("t"),
      Flag.withDescription("A target to configure; repeat for more (default: detected)"),
      Flag.atLeast(0),
    ),
    force: Flag.Boolean("force").pipe(
      Flag.withAlias("f"),
      Flag.withDescription("Overwrite an existing config"),
      Flag.withDefault(false),
    ),
    androidNamespace: Flag.String("android-namespace").pipe(
      Flag.withSchema(Init.AndroidNamespace),
      Flag.withDescription(
        "The Android module's namespace, such as com.example.app (default: from its build.gradle)",
      ),
      Flag.optional,
    ),
    translationModules: Flag.Boolean("translation-modules").pipe(
      Flag.withDescription("Load TypeScript translation modules (default: JSON only)"),
      Flag.withDefault(false),
    ),
    yes: Flag.Boolean("yes").pipe(
      Flag.withAlias("y"),
      Flag.withDescription("Don't ask; take the flags and what was detected"),
      Flag.withDefault(false),
    ),
  },
  Effect.fn("Cli.init")(function* (input) {
    const flags = yield* root;
    const path = yield* Path.Path;
    const cwd = path.resolve(flags.cwd);
    const platforms = yield* Init.detect(cwd);
    yield* Array.isArrayEmpty(platforms)
      ? Effect.logInfo("Found no Vite, Xcode, SwiftPM or Android project here.")
      : Effect.logInfo(`Found ${Array.join(platforms, ", ")}.`);
    const namespace = Option.isSome(input.androidNamespace)
      ? input.androidNamespace
      : yield* Init.androidNamespace(cwd);
    const detected: Init.Options = {
      sourceLocale: input.sourceLocale,
      locales: Option.match(input.locales, {
        onNone: () => [input.sourceLocale],
        onSome: (list) =>
          Array.filter(Array.map(String.split(list, ","), String.trim), String.isNonEmpty),
      }),
      targets: Array.isReadonlyArrayEmpty(input.targets)
        ? Init.targetsFor(platforms)
        : Array.dedupe(input.targets),
      translationModules: input.translationModules,
      ...optionalKey("androidNamespace", namespace),
    };
    const { canPrompt } = yield* TerminalCapabilities.TerminalCapabilities;
    const options = canPrompt && !input.yes ? yield* ask(detected) : detected;
    const written = yield* Init.write(
      cwd,
      options,
      input.force,
      Option.getOrElse(flags.config, () => "effect-l10n.config.ts"),
    );
    yield* Effect.forEach(written, (file) => Effect.logInfo(`Wrote ${file}`), {
      concurrency: 1,
      discard: true,
    });
    yield* Effect.logInfo(
      `Next: install ${Array.join(
        [
          "@thomasfosterau/effect-l10n",
          ...Array.map(options.targets, (target) => `@thomasfosterau/effect-l10n-${target}`),
          "effect",
        ],
        " ",
      )}, then run effect-l10n compile.`,
    );
  }),
).pipe(
  Command.withDescription(
    "Write a config, a sample catalog and translation files, for the project type detected",
  ),
  Command.withExamples([
    {
      command: "effect-l10n init --source-locale en --locales en,de,fr --yes",
      description: "Scaffold a project in English, German and French without asking",
    },
  ]),
);

const namespacePrompt = (namespace: string) =>
  Prompt.String({
    message: "Android module's namespace",
    default: namespace,
    validate: (value) =>
      Schema.decodeEffect(Init.AndroidNamespace)(value).pipe(
        Effect.mapError(() => "Enter a namespace such as com.example.app"),
      ),
  });

/** Asks for `init`'s options, starting from what the flags and detection gave. */
const ask = (detected: Init.Options) =>
  Effect.gen(function* () {
    const sourceLocale = yield* Prompt.run(
      Prompt.String({ message: "Source locale", default: detected.sourceLocale }),
    );
    const locales = yield* Prompt.run(
      Prompt.String({
        message: "Locales, comma-separated",
        default: Array.join(Array.dedupe([sourceLocale, ...detected.locales]), ","),
      }),
    );
    const targets = yield* Prompt.run(
      Prompt.MultiSelect({
        message: "Targets",
        choices: Array.map(Init.TargetName.literals, (value) => ({
          title: value,
          value,
          selected: Array.contains(detected.targets, value),
        })),
        min: 1,
      }),
    );
    const namespace = Array.contains(targets, "android")
      ? Option.some(yield* Prompt.run(namespacePrompt(detected.androidNamespace ?? "")))
      : Option.none();

    return {
      sourceLocale,
      locales: Array.filter(Array.map(String.split(locales, ","), String.trim), String.isNonEmpty),
      targets,
      translationModules: detected.translationModules ?? false,
      ...optionalKey("androidNamespace", namespace),
    };
  });

const migrate = Command.make(
  "migrate",
  {
    files: Argument.String("files").pipe(
      Argument.withDescription(
        "The files to read, relative to --cwd, with {locale} and optionally {namespace} in the path",
      ),
    ),
    from: Flag.Literals("from", Migrate.Library.literals).pipe(
      Flag.withDescription("The library the files are for"),
    ),
    contexts: Flag.String("context").pipe(
      Flag.withDescription("A context an i18next app passes, such as male; repeat for more"),
      Flag.atLeast(0),
    ),
    catalog: Flag.String("catalog").pipe(
      Flag.withDescription(
        "The catalog to write, relative to --cwd (default: migrated, where the config has its catalogs)",
      ),
      Flag.optional,
    ),
    force: Flag.Boolean("force").pipe(
      Flag.withAlias("f"),
      Flag.withDescription("Replace that catalog, and the translations the project already has"),
      Flag.withDefault(false),
    ),
    dryRun: Flag.Boolean("dry-run").pipe(
      Flag.withDescription("Say what would be imported, but write nothing"),
      Flag.withDefault(false),
    ),
  },
  Effect.fn("Cli.migrate")(function* (options) {
    const { cwd, config, project } = yield* loadProject();
    const { notes, messages, translations, files } = yield* Migrate.run(
      cwd,
      config,
      project,
      options,
    );
    yield* logNotes(notes);
    yield* Effect.forEach(files, (file) => Effect.logInfo(`Wrote ${file}`), {
      concurrency: 1,
      discard: true,
    });
    const errors = Array.filter(notes, ({ severity }) => severity === "error").length;
    const summary = `Imported ${messages} messages and ${translations} translations${
      options.dryRun ? " (dry run)" : ""
    }; ${errors} not imported.`;
    yield* errors > 0 ? Effect.logWarning(summary) : Effect.logInfo(summary);
    return yield* errors > 0
      ? Effect.fail(new Output.ProblemsFound({ errors, warnings: notes.length - errors }))
      : Effect.void;
  }),
).pipe(
  Command.withDescription(
    "Import another library's messages: a catalog from the source locale's files, and translations from the others'",
  ),
  Command.withExamples([
    {
      command: "effect-l10n migrate --from paraglide 'messages/{locale}.json'",
      description: "Import a Paraglide project's messages",
    },
    {
      command:
        "effect-l10n migrate --from i18next --context male --context female 'locales/{locale}/{namespace}.json'",
      description: "Import an i18next project's, a namespace per file",
    },
  ]),
);

/** `sync --prune` found no messages at all, so it won't delete every translation. */
class NoMessages extends Schema.TaggedError<NoMessages, { readonly brand: unique symbol }>()(
  "NoMessages",
  {},
) {
  override get message(): string {
    return "The project has no messages, so --prune would delete every translation; check the config's catalogs.";
  }
}

const sync = Command.make(
  "sync",
  {
    prune: Flag.Boolean("prune").pipe(
      Flag.withDescription("Delete translations whose message is gone"),
      Flag.withDefault(false),
    ),
  },
  Effect.fn("Cli.sync")(function* ({ prune }) {
    const { project, dir } = yield* loadProject();
    if (prune && Array.isReadonlyArrayEmpty(project.messages)) {
      return yield* new NoMessages();
    }
    const { recorded, orphans } = Translator.sync(project);
    const saved = yield* Translator.save(recorded, dir);
    const [removed, kept] = Array.partition(orphans, (orphan) =>
      prune && !inModule(orphan) ? Result.succeed(orphan) : Result.fail(orphan),
    );
    const pruned = yield* Translator.remove(removed, dir);
    yield* Effect.forEach(
      kept,
      ({ file = "", messageId }) => Effect.logWarning(`${file}: ${messageId}: its message is gone`),
      { concurrency: 1, discard: true },
    );
    const files = Array.dedupe([...saved, ...pruned]).length;
    return yield* Effect.logInfo(
      `Recorded hashes for ${count(recorded.length, "translation")} and deleted ${removed.length}; ${count(files, "file")} written.`,
    );
  }),
).pipe(
  Command.withDescription(
    "Record what each translation was made from, where its file doesn't say, so that later changes show it as stale",
  ),
  Command.withExamples([
    { command: "effect-l10n sync", description: "Record missing hashes; delete nothing" },
    { command: "effect-l10n sync --prune", description: "Also delete what no message uses" },
  ]),
);

const flatFiles = Argument.String("files").pipe(
  Argument.withDescription("The files, relative to --cwd, with {locale} in the path"),
);

const exportFlat = Command.make(
  "export",
  { files: flatFiles },
  Effect.fn("Cli.export")(function* ({ files }) {
    const { cwd, config, project } = yield* loadProject();
    const written = yield* Option.match(yield* Documents.formatOf(config, files), {
      onNone: () => Flat.write(cwd, config, project, files),
      onSome: (format) => Documents.write(cwd, config, project, format, files),
    });
    yield* Effect.logInfo(
      `Exported ${count(written.messages, "message")} and ${count(written.translations, "translation")}, ${count(written.files.length, "file")} written.`,
    );
  }),
).pipe(
  Command.withDescription(
    "Write each locale's texts for translation tools: in the config's exchange format for the files' extension, or as flat JSON, message ID to text",
  ),
  Command.withExamples([
    {
      command: "effect-l10n export 'flat/{locale}.json'",
      description: "Write flat/en.json, flat/de.json and so on",
    },
    {
      command: "effect-l10n export 'xliff/{locale}.xlf'",
      description: "Write XLIFF, with `xliff2()` in the config's `exchange`",
    },
  ]),
);

const importFlat = Command.make(
  "import",
  {
    files: flatFiles,
    state: Flag.Literals("state", ["new", "translated", "reviewed", "final"]).pipe(
      Flag.withDescription(
        "What new and changed translations become, unless the file says (default: translated)",
      ),
      Flag.withDefault("translated"),
    ),
    dryRun: Flag.Boolean("dry-run").pipe(
      Flag.withDescription("Say what would be imported, but write nothing"),
      Flag.withDefault(false),
    ),
  },
  Effect.fn("Cli.import")(function* ({ files, state, dryRun }) {
    const { flags, cwd, config, project, dir } = yield* loadProject();
    const found = yield* Option.match(yield* Documents.formatOf(config, files), {
      onNone: () => Flat.read(cwd, config, project, { files, state }),
      onSome: (format) => Documents.read(cwd, config, project, format, { files, state }),
    });
    const written = dryRun ? [] : yield* Translator.save(found.translations, dir);
    yield* logNotes(found.notes);
    yield* Output.print(flags.format, yield* Report.locateAll(project, found.diagnostics, cwd));
    const all = [...found.notes, ...found.diagnostics];
    const errors = Array.countBy(all, ({ severity }) => severity === "error");
    const summary = `Imported ${count(found.translations.length, "translation")}${
      dryRun ? " (dry run)" : `, ${count(written.length, "file")} written`
    }; ${found.unchanged} unchanged, ${count(errors, "error")}.`;
    yield* errors > 0 ? Effect.logWarning(summary) : Effect.logInfo(summary);
    return yield* errors > 0
      ? Effect.fail(new Output.ProblemsFound({ errors, warnings: all.length - errors }))
      : Effect.void;
  }),
).pipe(
  Command.withDescription(
    "Read translations back from the files `export` wrote, keeping those that haven't changed as they are",
  ),
  Command.withExamples([
    {
      command: "effect-l10n import 'flat/{locale}.json'",
      description: "Import what a translation tool changed",
    },
  ]),
);

/**
 * The `effect-l10n` command, with its subcommands.
 *
 * @category commands
 * @since 0.1.0
 */
export const command = root.pipe(
  Command.withSubcommands([
    init,
    compile,
    watch,
    validate,
    translate,
    review,
    status,
    sync,
    exportFlat,
    importFlat,
    migrate,
  ]),
);

/**
 * Runs the CLI with the arguments `Stdio` gives, printing why it failed, if
 * it did, before failing. `--help`, `--version`, `--completions`,
 * `--wizard` and `--log-level` are built in.
 *
 * @category running
 * @since 0.1.0
 */
export const run = Command.run(command, { version }).pipe(Effect.tapCause(Output.reportFailure));
