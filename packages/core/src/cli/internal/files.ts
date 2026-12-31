// What flat JSON files and the config's exchange formats share: finding a
// file per locale, and merging what the files hold into the project.
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as String from "effect/String";
import { MessageId } from "../../Catalog";
import type { Config } from "../../Config";
import { type Diagnostic, report } from "../../Diagnostic";
import { ExchangeError, type Progress } from "../../Exchange";
import { optionalKey } from "../../internal/optional";
import { chainsOf, inModule, partialOf, sourcesOf } from "../../internal/projectSources";
import { staleIn } from "../../internal/stale";
import type { Locale } from "../../Locale";
import { parseResult } from "../../messageformat/Parser";
import type { Project } from "../../Project";
import {
  hashContext,
  hashSource,
  index,
  type Index,
  lookup,
  type Source,
  type State,
  Translation,
  validate,
} from "../../Translation";
import type { Note } from "../Migrate";

const localePart = "{locale}";

const needsLocale = (files: string): Effect.Effect<void, ExchangeError> =>
  files.includes(localePart)
    ? Effect.void
    : Effect.fail(
        new ExchangeError({ details: `\`${files}\` needs ${localePart} where the locale goes` }),
      );

/** Every locale that has texts of its own to translate. */
export const targetsOf = (config: Config): ReadonlyArray<Locale> =>
  Array.filter(
    Array.dedupe([...config.locales, ...config.layers]),
    (locale) => locale !== config.sourceLocale,
  );

/** The messages that need translating, by ID. */
export const translatable = (project: Project): ReadonlyArray<Source> =>
  Array.sort(
    Array.filter(sourcesOf(project), (source) => !source.doNotTranslate),
    Order.mapInput(Order.String, (source: Source) => source.id),
  );

/** Fails if `files`, a path relative to `root`, is nowhere to export to. */
export const checkOutput = Effect.fnUntraced(function* (
  root: string,
  config: Config,
  files: string,
) {
  yield* needsLocale(files);
  const path = yield* Path.Path;
  const inside = path.relative(path.join(root, config.translations.dir), path.join(root, files));
  yield* inside.startsWith("..")
    ? Effect.void
    : new ExchangeError({
        details: `\`${files}\` is in the project's translations directory, whose files hold more than text; choose another`,
      });
});

/** Writes a locale's file and gives its path. */
export const save = Effect.fnUntraced(function* (
  root: string,
  files: string,
  locale: string,
  text: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = files.replaceAll(localePart, locale);
  const target = path.join(root, file);
  yield* fs.makeDirectory(path.dirname(target), { recursive: true }).pipe(
    Effect.andThen(fs.writeFileString(target, text)),
    Effect.mapError((error) => new ExchangeError({ details: `${file}: ${error.message}` })),
  );

  return file;
});

/** A locale's file, whose name may have `_` for `-`, if there is one. */
const open = Effect.fnUntraced(function* <A>(
  root: string,
  files: string,
  locale: string,
  decode: (text: string) => Effect.Effect<A, { readonly message: string }>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const names = Array.map(Array.dedupe([locale, locale.replaceAll("-", "_")]), (tag) =>
    files.replaceAll(localePart, tag),
  );
  const found = yield* Effect.filter(names, (file) => fs.exists(path.join(root, file)), {
    concurrency: 1,
  }).pipe(Effect.mapError((error) => new ExchangeError({ details: error.message })));
  return yield* Effect.transposeOption(
    Option.map(Array.head(found), (file) =>
      fs.readFileString(path.join(root, file)).pipe(
        Effect.flatMap(decode),
        Effect.mapBoth({
          onFailure: (error) => new ExchangeError({ details: `${file}: ${error.message}` }),
          onSuccess: (content) => ({ file, content }),
        }),
      ),
    ),
  );
});

/** The files that are there, each decoded, and the locales without one. */
export const openAll = Effect.fnUntraced(function* <A>(
  root: string,
  files: string,
  locales: ReadonlyArray<Locale>,
  decode: (text: string) => Effect.Effect<A, { readonly message: string }>,
) {
  yield* needsLocale(files);
  const found = yield* Effect.forEach(
    locales,
    (locale) => Effect.map(open(root, files, locale, decode), (file) => ({ locale, file })),
    { concurrency: 8 },
  );

  return Array.partition(found, ({ locale, file }) =>
    Result.fromOption(
      Option.map(file, (one) => ({ locale, ...one })),
      () => locale,
    ),
  );
});

/** Fails if no locale has a file, and otherwise says which don't. */
export const missingNotes = (
  files: string,
  missing: ReadonlyArray<Locale>,
  found: ReadonlyArray<unknown>,
): Effect.Effect<ReadonlyArray<Note>, ExchangeError> =>
  Array.isReadonlyArrayEmpty(found)
    ? Effect.fail(new ExchangeError({ details: `found no locale's file at ${files}` }))
    : Effect.succeed(
        Array.map(missing, (locale): Note => ({
          severity: "warning",
          file: files,
          details: `found no file for ${locale}`,
        })),
      );

/** One text a file holds. */
export interface Incoming {
  readonly locale: Locale;
  readonly file: string;
  readonly id: string;
  /** In MessageFormat 2; empty for no translation. */
  readonly text: string;
  /** Where the file says it is in its workflow. */
  readonly state: Option.Option<Progress>;
  /** The source message when the file was written, if the file says. */
  readonly source: Option.Option<string>;
  /** Whether the file was written with a translation that had become stale. */
  readonly isStale: boolean;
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

/** A project and the texts to merge into it. */
interface Merge {
  readonly project: Project;
  readonly indexed: Index;
  readonly partial: ReadonlyArray<string>;
  readonly state: State;
  readonly texts: HashMap.HashMap<string, string>;
  readonly isStale: (locale: string, messageId: string) => boolean;
}

const keyOf = (locale: string, id: string): string => `${locale}\u0000${id}`;

const isSameText = (first: string, second: string): boolean =>
  first === second || hashSource(first) === hashSource(second);

/** The text a partial locale shows without a translation of its own, unless that is the source's. */
export const inheritedText = (
  project: Project,
  textOf: (locale: string) => Option.Option<string>,
  locale: string,
): Option.Option<string> =>
  Array.contains(partialOf(project), locale)
    ? Array.findFirst(
        Array.filter(
          Array.drop(
            Option.getOrElse(Record.get(chainsOf(project), locale), () => [locale]),
            1,
          ),
          (parent) => parent !== project.sourceLocale,
        ),
        textOf,
      )
    : Option.none();

/** What a partial locale would show once the files are merged, without its own translation. */
const inheritedBy = (from: Merge, source: Source, locale: string): Option.Option<string> =>
  inheritedText(
    from.project,
    (parent) =>
      Option.orElse(HashMap.get(from.texts, keyOf(parent, source.id)), () =>
        Option.map(lookup(from.indexed, parent, source.id), (translation) => translation.source),
      ),
    locale,
  );

/**
 * The text a translation was made from: what the files say it was at the
 * export, since the project's may have changed since then.
 */
const basisOf = (from: Merge, source: Source, one: Incoming): string =>
  inheritedBy(from, source, one.locale).pipe(
    Option.orElse(() => one.source),
    Option.getOrElse(() => source.source),
  );

/** One text's outcome: a translation to save, findings about it, or neither if it is unchanged. */
interface Outcome {
  readonly translation: Option.Option<Translation>;
  readonly diagnostics: ReadonlyArray<Diagnostic>;
}

const unchanged: Outcome = { translation: Option.none(), diagnostics: [] };

const checked = (from: Merge, source: Source, translation: Translation): Outcome => {
  const current = Option.getOrElse(
    inheritedBy(from, source, translation.locale),
    () => source.source,
  );
  const diagnostics = validate(source, translation, {}, current);
  const rejected = Array.some(diagnostics, (diagnostic) => diagnostic.severity === "error");
  return { translation: rejected ? Option.none() : Option.some(translation), diagnostics };
};

/** A text the project doesn't have yet, checked as a translation of its source. */
const changed = (
  from: Merge,
  source: Source,
  one: Incoming,
  existing: Option.Option<Translation>,
): Outcome =>
  Result.match(parseResult(one.text), {
    onFailure: (error) => ({
      translation: Option.none(),
      diagnostics: Option.toArray(
        report({}, "error", error.reason, { messageId: source.id, locale: one.locale }),
      ),
    }),
    onSuccess: (message) => {
      const basis = basisOf(from, source, one);
      return checked(
        from,
        source,
        new Translation({
          messageId: MessageId.make(source.id),
          locale: one.locale,
          source: one.text,
          message,
          // Tools fill in the source text where there is no translation.
          state: Option.getOrElse(one.state, () =>
            isSameText(one.text, basis) ? "new" : from.state,
          ),
          sourceHash: hashSource(basis),
          contextHash: hashContext(source.context),
          ...optionalKey(
            "file",
            Option.flatMap(existing, ({ file }) => Option.fromUndefinedOr(file)),
          ),
        }),
      );
    },
  });

const rank = (state: State): number =>
  Option.getOrElse(
    Array.findFirstIndex(["translated", "reviewed", "final"], (each) => each === state),
    () => -1,
  );

/**
 * The same text again, whose state may have moved on: someone vouched for
 * it, or for a stale one, that it still fits. A state never moves back, as
 * some tools give every text the same one.
 */
const advanced = (
  from: Merge,
  source: Source,
  one: Incoming,
  existing: Translation,
): Option.Option<Outcome> =>
  Option.flatMap(one.state, (state) => {
    const isStale = from.isStale(one.locale, source.id);
    const fitsAgain = isStale && one.isStale && state !== "new";
    if (!fitsAgain && (isStale || rank(state) <= rank(existing.state))) return Option.none();
    const translation = new Translation({
      messageId: existing.messageId,
      locale: existing.locale,
      source: existing.source,
      message: existing.message,
      state: rank(state) > rank(existing.state) ? state : existing.state,
      ...optionalKey("origin", Option.fromUndefinedOr(existing.origin)),
      ...optionalKey("file", Option.fromUndefinedOr(existing.file)),
      ...(fitsAgain
        ? {
            sourceHash: hashSource(basisOf(from, source, one)),
            contextHash: hashContext(source.context),
          }
        : {
            ...optionalKey("sourceHash", Option.fromUndefinedOr(existing.sourceHash)),
            ...optionalKey("contextHash", Option.fromUndefinedOr(existing.contextHash)),
          }),
    });
    return Option.some(checked(from, source, translation));
  });

const mergeOne = (
  from: Merge,
  sources: Record.ReadonlyRecord<string, Source>,
  one: Incoming,
): Result.Result<Outcome, Pick<Note, "severity" | "details">> =>
  Option.match(Record.get(sources, one.id), {
    onNone: () => Result.fail({ severity: "warning", details: "the project doesn't translate it" }),
    onSome: (source) => {
      if (String.isEmpty(one.text)) return Result.succeed(unchanged);
      const existing = lookup(from.indexed, one.locale, source.id);
      const outcome = Option.match(existing, {
        // What a partial locale shows anyway isn't a translation of its own.
        onNone: () =>
          Array.contains(from.partial, one.locale) &&
          isSameText(one.text, basisOf(from, source, one))
            ? unchanged
            : changed(from, source, one, existing),
        onSome: (translation) =>
          isSameText(translation.source, one.text)
            ? Option.getOrElse(advanced(from, source, one, translation), () => unchanged)
            : changed(from, source, one, existing),
      });
      return outcome !== unchanged && Option.exists(existing, inModule)
        ? Result.fail({
            severity: "error",
            details: "its translation is in a TypeScript module, to change by hand",
          })
        : Result.succeed(outcome);
    },
  });

/**
 * Compares each text with the translation the project has: the same text is
 * left alone unless its state has moved on, and a new or changed one becomes
 * a translation in the file's state, or else in `state`.
 */
export const merge = (
  project: Project,
  state: State,
  incoming: ReadonlyArray<Incoming>,
): Imported => {
  const translated = translatable(project);
  const from: Merge = {
    project,
    indexed: index(project.translations),
    partial: partialOf(project),
    state,
    texts: HashMap.fromIterable(
      Array.filterMap(incoming, ({ locale, id, text }) =>
        String.isEmpty(text) ? Result.failVoid : Result.succeed([keyOf(locale, id), text] as const),
      ),
    ),
    isStale: staleIn(project, translated),
  };
  const sources = Record.fromEntries(
    Array.map(translated, (source) => [source.id, source] as const),
  );
  const [outcomes, notes] = Array.partition(incoming, (one) =>
    Result.mapError(mergeOne(from, sources, one), ({ severity, details }): Note => ({
      severity,
      file: one.file,
      details: `${one.id}: ${details}`,
    })),
  );
  return {
    translations: Array.getSomes(Array.map(outcomes, ({ translation }) => translation)),
    unchanged: Array.countBy(outcomes, (outcome) => outcome === unchanged),
    diagnostics: Array.flatMap(outcomes, ({ diagnostics }) => diagnostics),
    notes,
  };
};
