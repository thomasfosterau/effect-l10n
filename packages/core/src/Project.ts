/**
 * The project loader: reads the config's catalogs and translation files
 * into one immutable {@link Project}, with every diagnostic found on the
 * way. Only a config, module or translation file that can't be read fails
 * the load.
 *
 * @since 0.1.0
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Path from "effect/Path";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";
import { check as checkIds, entries, type Entry, MessageId } from "./Catalog";
import { type Config, ConfigError, ProjectConfig } from "./Config";
import {
  Diagnostic,
  DuplicateTranslation,
  InvalidMessageId,
  report,
  Severities,
  type Overrides,
  TypeScriptTranslationsDisabled,
  UnknownLocale,
} from "./Diagnostic";
import { optionalKey } from "./internal/optional";
import { pseudoTranslations } from "./internal/pseudo";
import { fallbackChain, fromString, Locale } from "./Locale";
import { Message } from "./Message";
import * as DataModel from "./messageformat/DataModel";
import { parseResult } from "./messageformat/Parser";
import { check as checkMessage } from "./messageformat/Validation";
import { ModuleLoader, type ModuleLoadError } from "./ModuleLoader";
import {
  File as TranslationFile,
  type FileEntry,
  type Source,
  Translation,
  updateHashes,
  validateAll,
} from "./Translation";

/**
 * A source message in a project: its ID, the catalog file it came from and,
 * when it parsed, its data model with spans.
 *
 * @category models
 * @since 0.1.0
 */
export class ProjectMessage extends Schema.Class<ProjectMessage, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-l10n/ProjectMessage",
)({
  id: Schema.String,
  file: Schema.optionalKey(Schema.String),
  message: Message,
  model: Schema.optionalKey(DataModel.Message),
}) {}

/**
 * A loaded project.
 *
 * @category models
 * @since 0.1.0
 */
export class Project extends Schema.Class<Project, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-l10n/Project",
)({
  sourceLocale: Locale,
  /** The time zone dates and times are in by default; the host's without one. */
  timeZone: Schema.optionalKey(Schema.String),
  /** The locales the project serves, the config's pseudo-locales last. */
  locales: Schema.Array(Locale),
  /** Locales that hold shared translations for their variants but aren't served. */
  layers: Schema.Array(Locale),
  /** Each regional variant's parent, a locale or a layer. */
  variants: Schema.Record(Schema.String, Locale),
  /**
   * Each served locale's fallback chain, itself first and the source last;
   * a chain may pass through layers.
   */
  fallbacks: Schema.Record(Schema.String, Schema.NonEmptyArray(Locale)),
  messages: Schema.Array(ProjectMessage),
  translations: Schema.Array(Translation),
  diagnostics: Schema.Array(Diagnostic),
}) {}

/**
 * A translation file couldn't be read or isn't valid JSON of the expected
 * shape.
 *
 * @category errors
 * @since 0.1.0
 */
export class TranslationFileError extends Schema.TaggedError<
  TranslationFileError,
  { readonly brand: unique symbol }
>()("TranslationFileError", { file: Schema.String, details: Schema.String }) {
  /** effect-l10n's name for this error. */
  readonly code = "translation-file-error";
  override get message(): string {
    return `${this.file}: ${this.details}`;
  }
}

/**
 * Why a project failed to load.
 *
 * @category errors
 * @since 0.1.0
 */
export type LoadError = ConfigError | ModuleLoadError | TranslationFileError;

const formatter = SchemaIssue.makeFormatterDefault();

/** The message's data model, or the diagnostics that say why it has none. */
const parseMessage = (
  source: string,
  overrides: Overrides,
  location: { readonly file?: string; readonly messageId: string; readonly locale?: string },
): readonly [Option.Option<DataModel.Message>, ReadonlyArray<Diagnostic>] =>
  Result.match(parseResult(source), {
    onFailure: (error) => [
      Option.none(),
      Option.toArray(report(overrides, "error", error.reason, location)),
    ],
    onSuccess: (model) => {
      const found = Arr.getSomes(
        Arr.map(
          checkMessage(
            model,
            Option.match(Option.fromUndefinedOr(location.locale), {
              onNone: () => ({}),
              onSome: (locale) => ({ locale }),
            }),
          ),
          (d) => report(overrides, d.severity, d.reason, location),
        ),
      );
      const invalid = Arr.some(found, (d) => d.severity === "error");
      return [invalid ? Option.none() : Option.some(model), found];
    },
  });

const projectMessage = (entry: Entry, overrides: Overrides) => {
  const file = Option.getOrUndefined(entry.file);
  const location = file === undefined ? { messageId: entry.id } : { messageId: entry.id, file };
  const [model, diagnostics] = parseMessage(entry.message.source, overrides, location);
  const fields = { id: entry.id, message: entry.message };
  const withFile = file === undefined ? fields : { ...fields, file };
  return {
    message: Option.match(model, {
      onNone: () => new ProjectMessage(withFile),
      onSome: (m) => new ProjectMessage({ ...withFile, model: m }),
    }),
    diagnostics,
  };
};

const fileEntry = (entry: FileEntry) => (P.isString(entry) ? { source: entry } : entry);

const translationsOf = (
  file: string,
  name: string,
  decoded: TranslationFile,
  overrides: Overrides,
): Effect.Effect<
  readonly [ReadonlyArray<Translation>, ReadonlyArray<Diagnostic>],
  TranslationFileError
> =>
  Schema.decodeEffect(Locale)(decoded.locale).pipe(
    Effect.mapError(
      (error) => new TranslationFileError({ file, details: `locale: ${formatter(error.issue)}` }),
    ),
    Effect.map((locale) => {
      const results = Arr.map(R.toEntries(decoded.messages), ([id, raw]) => {
        const entry = fileEntry(raw);
        const location = { file, messageId: id, locale };
        const messageId = Schema.decodeOption(MessageId)(id);
        if (Option.isNone(messageId)) {
          return [
            Option.none<Translation>(),
            Option.toArray(report(overrides, "error", new InvalidMessageId({ id }), location)),
          ] as const;
        }
        const [model, diagnostics] = parseMessage(entry.source, overrides, location);
        return [
          Option.map(
            model,
            (message) =>
              new Translation({
                messageId: messageId.value,
                locale,
                source: entry.source,
                message,
                state: entry.state ?? "translated",
                assumedState: entry.state === undefined,
                ...optionalKey("sourceHash", Option.fromUndefinedOr(entry.sourceHash)),
                ...optionalKey("contextHash", Option.fromUndefinedOr(entry.contextHash)),
                ...optionalKey("origin", Option.fromUndefinedOr(entry.origin)),
                file: name,
              }),
          ),
          diagnostics,
        ] as const;
      });
      return [
        Arr.getSomes(Arr.map(results, ([t]) => t)),
        Arr.flatMap(results, ([, d]) => d),
      ] as const;
    }),
  );

/** Where a translation came from. */
interface Origin {
  readonly file: string;
  readonly locale: string;
  readonly messageId: string;
}

const keyOf = (locale: string, messageId: string): string => `${locale}\u0000${messageId}`;

/** Each file's locales that the config doesn't list, once per file. */
const unknownLocales = (
  config: Config,
  origins: ReadonlyArray<Origin>,
  overrides: Overrides,
): ReadonlyArray<Diagnostic> => {
  const configured = [...config.locales, ...config.layers];
  const unknown = Arr.filter(origins, ({ locale }) => !Arr.some(configured, (l) => l === locale));
  return Arr.getSomes(
    Arr.map(
      Arr.dedupeWith(unknown, (a, b) => a.file === b.file && a.locale === b.locale),
      ({ file, locale }) =>
        report(overrides, "error", new UnknownLocale({ configured }), { file, locale }),
    ),
  );
};

/** Each translation of a message its locale already has one of. */
const duplicateTranslations = (
  origins: ReadonlyArray<Origin>,
  overrides: Overrides,
): ReadonlyArray<Diagnostic> =>
  Arr.flatMap(
    R.values(Arr.groupBy(origins, ({ locale, messageId }) => keyOf(locale, messageId))),
    ([first, ...rest]) =>
      Arr.getSomes(
        Arr.map(rest, (origin) =>
          report(overrides, "warning", new DuplicateTranslation({ used: first.file }), origin),
        ),
      ),
  );

const decodeFile = Schema.decodeUnknownEffect(Schema.fromJsonString(TranslationFile));

const isTranslationFile = Schema.is(TranslationFile);

const loadTranslations = Effect.fnUntraced(function* (
  config: Config,
  root: string,
  overrides: Overrides,
) {
  if (config.translations.format !== "json") {
    return yield* new ConfigError({
      details: `translations.format ${config.translations.format} isn't supported yet; use json`,
    });
  }
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const loader = yield* ModuleLoader;
  const dir = path.join(root, config.translations.dir);
  const files = yield* fs
    .glob("**/*.json", { root: dir })
    .pipe(
      Effect.mapError((error) => new TranslationFileError({ file: dir, details: error.message })),
    );
  const modules = yield* fs.glob("**/*.ts", { root: dir }).pipe(
    Effect.mapError((error) => new TranslationFileError({ file: dir, details: error.message })),
    Effect.map((names) => Arr.filter(names, (name) => !name.endsWith(".d.ts"))),
  );
  const fromJson = (name: string, file: string) =>
    fs.readFileString(path.join(dir, name)).pipe(
      Effect.mapError((error) => new TranslationFileError({ file, details: error.message })),
      Effect.flatMap((text) =>
        decodeFile(text).pipe(
          Effect.mapError(
            (error) => new TranslationFileError({ file, details: formatter(error.issue) }),
          ),
        ),
      ),
      Effect.map((decoded): ReadonlyArray<TranslationFile> => [decoded]),
    );
  // A module's translations are its exports made with `Translation.make` or `partial`.
  const fromModule = (name: string) =>
    Effect.map(loader.load(path.join(dir, name)), (exports): ReadonlyArray<TranslationFile> =>
      Arr.filter(R.values(exports), isTranslationFile),
    );
  const sources = Arr.sort(
    [
      ...Arr.map(files, (name) => ({ name, json: true })),
      ...(config.translations.modules ? Arr.map(modules, (name) => ({ name, json: false })) : []),
    ],
    Order.mapInput(Order.String, (source: { readonly name: string }) => source.name),
  );
  const disabled = config.translations.modules
    ? []
    : Arr.getSomes(
        Arr.map(Arr.sort(modules, Order.String), (name) =>
          report(overrides, "warning", new TypeScriptTranslationsDisabled(), {
            file: path.join(config.translations.dir, name),
          }),
        ),
      );
  const loaded = yield* Effect.forEach(
    sources,
    ({ name, json }) => {
      const file = path.join(config.translations.dir, name);
      const read: Effect.Effect<
        ReadonlyArray<TranslationFile>,
        TranslationFileError | ModuleLoadError
      > = json ? fromJson(name, file) : fromModule(name);
      return read.pipe(
        Effect.flatMap((decoded) =>
          Effect.forEach(decoded, (each) => translationsOf(file, name, each, overrides), {
            concurrency: 1,
          }),
        ),
        Effect.map((results) => ({
          file,
          translations: Arr.flatMap(results, ([translations]) => translations),
          diagnostics: Arr.flatMap(results, ([, diagnostics]) => diagnostics),
        })),
      );
    },
    { concurrency: 8 },
  );
  const origins = Arr.flatMap(loaded, ({ file, translations }) =>
    Arr.map(translations, ({ locale, messageId }): Origin => ({ file, locale, messageId })),
  );
  return [
    Arr.flatMap(loaded, ({ translations }) => translations),
    [
      ...disabled,
      ...Arr.flatMap(loaded, ({ diagnostics }) => diagnostics),
      ...unknownLocales(config, origins, overrides),
      ...duplicateTranslations(origins, overrides),
    ],
    // Reversed, so the first file wins here as it does in `Translation.index`.
    R.fromEntries(
      Arr.map(Arr.reverse(origins), ({ file, locale, messageId }): readonly [string, string] => [
        keyOf(locale, messageId),
        file,
      ]),
    ),
  ] as const;
});

/** A translation finding, with the file of the translation it is about. */
const withFile =
  (files: R.ReadonlyRecord<string, string>) =>
  (diagnostic: Diagnostic): Diagnostic =>
    Option.match(R.get(files, keyOf(diagnostic.locale ?? "", diagnostic.messageId ?? "")), {
      onNone: () => diagnostic,
      onSome: (file) =>
        new Diagnostic({
          severity: diagnostic.severity,
          reason: diagnostic.reason,
          file,
          messageId: diagnostic.messageId,
          locale: diagnostic.locale,
        }),
    });

/**
 * Loads the project the `ProjectConfig` describes; `root` is the directory
 * its catalog globs and translations directory are relative to.
 *
 * @category loading
 * @since 0.1.0
 */
export const load = Effect.fn("Project.load")(function* (root = ".") {
  const config = yield* ProjectConfig;
  const loader = yield* ModuleLoader;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const overrides: Overrides = { ...(yield* Severities), ...config.severities };

  const matched = yield* Effect.forEach(
    config.catalogs,
    (pattern) =>
      fs
        .glob(pattern, { root })
        .pipe(
          Effect.mapError((error) => new ConfigError({ details: `catalogs: ${error.message}` })),
        ),
    { concurrency: 1 },
  );
  const files = Arr.dedupe(Arr.sort(Arr.flatten(matched), Order.String));
  const found = yield* Effect.forEach(
    files,
    (file) =>
      Effect.map(loader.load(path.join(root, file)), (exports) =>
        entries(exports, Option.some(file)),
      ),
    { concurrency: 8 },
  );
  const all = Arr.flatten(found);
  const messages = Arr.map(all, (entry) => projectMessage(entry, overrides));
  const [translations, translationDiagnostics, translationFiles] = yield* loadTranslations(
    config,
    root,
    overrides,
  );
  const validated: ReadonlyArray<Source> = Arr.filterMap(messages, ({ message }) =>
    message.model === undefined
      ? Result.failVoid
      : Result.succeed({
          id: message.id,
          source: message.message.source,
          message: message.model,
          doNotTranslate: message.message.doNotTranslate ?? false,
          requiresReview: message.message.requiresReview ?? config.requiresReview,
          ...optionalKey("maxLength", Option.fromUndefinedOr(message.message.maxLength)),
          ...optionalKey("context", Option.fromUndefinedOr(message.message.context)),
        }),
  );
  const chainOf = (locale: Locale) =>
    fallbackChain(locale, {
      fallbacks: config.fallbacks,
      parents: config.variants,
      source: config.sourceLocale,
    });
  const chains = R.fromEntries(
    Arr.map([...config.locales, ...config.layers], (locale) => [locale, chainOf(locale)] as const),
  );
  const checked = {
    sourceLocale: config.sourceLocale,
    chains,
    partial: [...R.keys(config.variants), ...config.layers],
  };
  // Generated after validation: what a translator would be told is no use here.
  const pseudo = Arr.getSuccesses(
    Arr.map(Arr.dedupe(config.pseudoLocales), (tag) =>
      Result.map(fromString(tag), (locale) => ({
        locale,
        translations: pseudoTranslations(validated, locale, tag),
      })),
    ),
  );
  return new Project({
    sourceLocale: config.sourceLocale,
    ...optionalKey("timeZone", Option.fromUndefinedOr(config.timeZone)),
    locales: [...config.locales, ...Arr.map(pseudo, ({ locale }) => locale)],
    layers: config.layers,
    variants: config.variants,
    fallbacks: R.fromEntries([
      ...Arr.map(config.locales, (locale) => [locale, chainOf(locale)] as const),
      ...Arr.map(pseudo, ({ locale }) => [locale, [locale, config.sourceLocale]] as const),
    ]),
    messages: Arr.map(messages, ({ message }) => message),
    translations: [
      ...updateHashes(validated, translations, checked),
      ...Arr.flatMap(pseudo, (each) => each.translations),
    ],
    diagnostics: [
      ...checkIds(all, overrides),
      ...Arr.flatMap(messages, ({ diagnostics }) => diagnostics),
      ...translationDiagnostics,
      ...Arr.map(
        validateAll(validated, translations, checked, overrides),
        withFile(translationFiles),
      ),
    ],
  });
});
