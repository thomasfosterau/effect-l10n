/**
 * `effect-l10n export` and `import`: the project's texts as flat JSON, a
 * file per locale that holds nothing but message IDs and MessageFormat 2
 * text, for translation tools that take key/value files.
 *
 * @since 0.3.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { MessageId } from "../Catalog";
import { type Config } from "../Config";
import { type Diagnostic, report } from "../Diagnostic";
import { optionalKey } from "../internal/optional";
import { chainsOf, inModule, partialOf, sourcesOf } from "../internal/projectSources";
import { type Locale } from "../Locale";
import { parseResult } from "../messageformat/Parser";
import type { Project } from "../Project";
import {
  hashContext,
  hashSource,
  index,
  type Index,
  lookup,
  type Source,
  State,
  Translation,
  validate,
} from "../Translation";
import type { Note } from "./Migrate";

/**
 * A flat file: each message's text, by the message's ID.
 *
 * @category models
 * @since 0.3.0
 */
export const Texts = Schema.Record(Schema.String, Schema.String);

/**
 * @category models
 * @since 0.3.0
 */
export type Texts = typeof Texts.Type;

/**
 * Nothing was exported or imported: the files' path won't do, or one of
 * them isn't a flat file.
 *
 * @category errors
 * @since 0.3.0
 */
export class FlatError extends Schema.TaggedError<FlatError, { readonly brand: unique symbol }>()(
  "FlatError",
  { details: Schema.String },
) {
  override get message(): string {
    return this.details;
  }
}

const TextsJson = Schema.fromJsonString(Texts, { space: 2 });
const encodeTexts = Schema.encodeEffect(TextsJson);
const decodeTexts = Schema.decodeEffect(TextsJson);

const localePart = "{locale}";

const needsLocale = (files: string): Effect.Effect<void, FlatError> =>
  files.includes(localePart)
    ? Effect.void
    : Effect.fail(
        new FlatError({ details: `\`${files}\` needs ${localePart} where the locale goes` }),
      );

/** Every locale that has texts of its own to translate. */
const targetsOf = (config: Config): ReadonlyArray<Locale> =>
  Array.filter(
    Array.dedupe([...config.locales, ...config.layers]),
    (locale) => locale !== config.sourceLocale,
  );

const translatable = (project: Project): ReadonlyArray<Source> =>
  Array.filter(sourcesOf(project), (source) => !source.doNotTranslate);

/**
 * What an export wrote.
 *
 * @category models
 * @since 0.3.0
 */
export interface Exported {
  readonly messages: number;
  readonly translations: number;
  readonly files: ReadonlyArray<string>;
}

/**
 * Writes the source text of each message to translate, and each locale's
 * own translations of them, to `files`, a path relative to the project root
 * such as `flat/{locale}.json`. A message a locale has no translation of is
 * left out of its file, inherited or not.
 *
 * @category exchanging
 * @since 0.3.0
 */
export const write = Effect.fn("Flat.write")(function* (
  root: string,
  config: Config,
  project: Project,
  files: string,
) {
  yield* needsLocale(files);
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const inside = path.relative(path.join(root, config.translations.dir), path.join(root, files));
  if (!inside.startsWith("..")) {
    return yield* new FlatError({
      details: `\`${files}\` is in the project's translations directory, whose files hold more than text; choose another`,
    });
  }
  const sources = Array.sort(
    translatable(project),
    Order.mapInput(Order.String, (source: Source) => source.id),
  );
  const indexed = index(project.translations);
  const save = Effect.fnUntraced(function* (locale: string, texts: Texts) {
    const file = files.replaceAll(localePart, locale);
    const target = path.join(root, file);
    yield* encodeTexts(texts).pipe(
      Effect.tap(fs.makeDirectory(path.dirname(target), { recursive: true })),
      Effect.flatMap((json) => fs.writeFileString(target, `${json}\n`)),
      Effect.mapError((error) => new FlatError({ details: `${file}: ${error.message}` })),
    );

    return file;
  });
  const translated = Array.map(targetsOf(config), (locale) => ({
    locale,
    texts: Record.fromEntries(
      Array.filterMap(sources, ({ id }) =>
        Result.fromOption(
          Option.map(lookup(indexed, locale, id), ({ source }) => [id, source] as const),
          () => id,
        ),
      ),
    ),
  }));
  const written = yield* Effect.forEach(
    [
      {
        locale: project.sourceLocale,
        texts: Record.fromEntries(Array.map(sources, ({ id, source }) => [id, source] as const)),
      },
      ...translated,
    ],
    ({ locale, texts }) => save(locale, texts),
    { concurrency: 1 },
  );

  return {
    messages: sources.length,
    translations: Array.reduce(translated, 0, (total, { texts }) => total + Record.size(texts)),
    files: written,
  } satisfies Exported;
});

/**
 * What to import: `files` is as for {@link write}, and `state` is what a
 * new or changed translation becomes.
 *
 * @category models
 * @since 0.3.0
 */
export interface ReadOptions {
  readonly files: string;
  readonly state: State;
}

/**
 * What an import found: the translations that are new or changed, to save;
 * how many are as the project has them; and what is wrong with the others.
 *
 * @category models
 * @since 0.3.0
 */
export interface Imported {
  readonly translations: ReadonlyArray<Translation>;
  readonly unchanged: number;
  readonly diagnostics: ReadonlyArray<Diagnostic>;
  readonly notes: ReadonlyArray<Note>;
}

/** A locale's file, whose name may have `_` for `-`, if there is one. */
const readTexts = Effect.fnUntraced(function* (root: string, files: string, locale: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const names = Array.map(Array.dedupe([locale, locale.replaceAll("-", "_")]), (tag) =>
    files.replaceAll(localePart, tag),
  );
  const found = yield* Effect.filter(names, (file) => fs.exists(path.join(root, file)), {
    concurrency: 1,
  }).pipe(Effect.mapError((error) => new FlatError({ details: error.message })));
  return yield* Effect.transposeOption(
    Option.map(Array.head(found), (file) =>
      fs.readFileString(path.join(root, file)).pipe(
        Effect.flatMap(decodeTexts),
        Effect.mapBoth({
          onFailure: (error) => new FlatError({ details: `${file}: ${error.message}` }),
          onSuccess: (texts) => ({ file, texts }),
        }),
      ),
    ),
  );
});

/** A project and the texts to import into it. */
interface Import {
  readonly project: Project;
  readonly indexed: Index;
  readonly chains: Record.ReadonlyRecord<string, ReadonlyArray<string>>;
  readonly state: State;
  /** Each locale's texts, the source's included. */
  readonly texts: HashMap.HashMap<string, Texts>;
}

const textIn = (from: Import, locale: string, id: string): Option.Option<string> =>
  Option.filter(
    Option.flatMap(HashMap.get(from.texts, locale), (texts) => Record.get(texts, id)),
    String.isNonEmpty,
  );

/**
 * The text a translation was made from: what the files say it was at the
 * export, since the project's may have changed since then.
 */
const basisOf = (from: Import, source: Source, locale: string): string => {
  const { project, indexed, chains } = from;
  const parents = Array.contains(partialOf(project), locale)
    ? Array.filter(
        Array.drop(
          Option.getOrElse(Record.get(chains, locale), () => [locale]),
          1,
        ),
        (parent) => parent !== project.sourceLocale,
      )
    : [];
  return Array.findFirst(parents, (parent) =>
    Option.orElse(textIn(from, parent, source.id), () =>
      Option.map(lookup(indexed, parent, source.id), (translation) => translation.source),
    ),
  ).pipe(
    Option.orElse(() => textIn(from, project.sourceLocale, source.id)),
    Option.getOrElse(() => source.source),
  );
};

/** One text's outcome: a translation to save, findings about it, or neither if it is unchanged. */
interface Outcome {
  readonly translation: Option.Option<Translation>;
  readonly diagnostics: ReadonlyArray<Diagnostic>;
}

const unchanged: Outcome = { translation: Option.none(), diagnostics: [] };

/** A text the project doesn't have yet, checked as a translation of its source. */
const changed = (
  from: Import,
  source: Source,
  locale: Locale,
  text: string,
  existing: Option.Option<Translation>,
): Outcome =>
  Result.match(parseResult(text), {
    onFailure: (error) => ({
      translation: Option.none(),
      diagnostics: Option.toArray(
        report({}, "error", error.reason, { messageId: source.id, locale }),
      ),
    }),
    onSuccess: (message) => {
      const basis = basisOf(from, source, locale);
      const translation = new Translation({
        messageId: MessageId.make(source.id),
        locale,
        source: text,
        message,
        // Tools fill in the source text where there is no translation.
        state: text === basis ? "new" : from.state,
        sourceHash: hashSource(basis),
        contextHash: hashContext(source.context),
        ...optionalKey(
          "file",
          Option.flatMap(existing, ({ file }) => Option.fromUndefinedOr(file)),
        ),
      });
      const diagnostics = validate(source, translation);
      const rejected = Array.some(diagnostics, (diagnostic) => diagnostic.severity === "error");
      return {
        translation: rejected ? Option.none() : Option.some(translation),
        diagnostics,
      };
    },
  });

const importText = (
  from: Import,
  sources: Record.ReadonlyRecord<string, Source>,
  locale: Locale,
  id: string,
  text: string,
): Result.Result<Outcome, Pick<Note, "severity" | "details">> =>
  Option.match(Record.get(sources, id), {
    onNone: () => Result.fail({ severity: "warning", details: "the project doesn't translate it" }),
    onSome: (source) => {
      const existing = lookup(from.indexed, locale, id);
      const isSame =
        String.isEmpty(text) ||
        Option.exists(
          existing,
          (translation) =>
            translation.source === text || hashSource(translation.source) === hashSource(text),
        );
      if (isSame) return Result.succeed(unchanged);
      return Option.exists(existing, inModule)
        ? Result.fail({
            severity: "error",
            details: "its translation is in a TypeScript module, to change by hand",
          })
        : Result.succeed(changed(from, source, locale, text, existing));
    },
  });

/**
 * Reads flat files back, and compares each text with the translation the
 * project has. Files carry no state, so a text that is the same is left
 * alone, and one that is new or changed becomes a translation in `state`,
 * unless it is still the source text, which is `new`. The source locale's
 * file says what text it was translated from. An empty text counts as no
 * translation, and a message a file lacks keeps the one it has.
 * `Translator.save` writes the result.
 *
 * @category exchanging
 * @since 0.3.0
 */
export const read = Effect.fn("Flat.read")(function* (
  root: string,
  config: Config,
  project: Project,
  { files, state }: ReadOptions,
) {
  yield* needsLocale(files);
  const targets = targetsOf(config);
  const found = yield* Effect.forEach(
    [project.sourceLocale, ...targets],
    (locale) => Effect.map(readTexts(root, files, locale), (file) => ({ locale, file })),
    { concurrency: 8 },
  );
  const present = Array.filterMap(found, ({ locale, file }) =>
    Result.fromOption(
      Option.map(file, (one) => ({ locale, ...one })),
      () => locale,
    ),
  );
  const [missing, toImport] = [
    Array.filter(targets, (locale) => !Array.some(present, (one) => one.locale === locale)),
    Array.filter(present, ({ locale }) => locale !== project.sourceLocale),
  ];
  if (Array.isReadonlyArrayEmpty(toImport)) {
    return yield* new FlatError({ details: `found no locale's file at ${files}` });
  }

  const from: Import = {
    project,
    indexed: index(project.translations),
    chains: chainsOf(project),
    state,
    texts: HashMap.fromIterable(
      Array.map(present, ({ locale, texts }) => [locale, texts] as const),
    ),
  };
  const sources = Record.fromEntries(
    Array.map(translatable(project), (source) => [source.id, source] as const),
  );
  const [outcomes, notes] = Array.partition(
    Array.flatMap(toImport, ({ locale, file, texts }) =>
      Array.map(Record.toEntries(texts), ([id, text]) => ({ locale, file, id, text })),
    ),
    ({ locale, file, id, text }) =>
      Result.mapError(
        importText(from, sources, locale, id, text),
        ({ severity, details }): Note => ({
          severity,
          file,
          details: `${id}: ${details}`,
        }),
      ),
  );
  return {
    translations: Array.getSomes(Array.map(outcomes, ({ translation }) => translation)),
    unchanged: Array.countBy(outcomes, (outcome) => outcome === unchanged),
    diagnostics: Array.flatMap(outcomes, ({ diagnostics }) => diagnostics),
    notes: [
      ...Array.map(missing, (locale): Note => ({
        severity: "warning",
        file: files,
        details: `found no file for ${locale}`,
      })),
      ...notes,
    ],
  } satisfies Imported;
});
