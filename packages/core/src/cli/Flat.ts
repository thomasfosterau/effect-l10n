/**
 * `effect-l10n export` and `import`: the project's texts as flat JSON, a
 * file per locale that holds nothing but message IDs and MessageFormat 2
 * text, for translation tools that take key/value files.
 *
 * @since 0.3.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import type { Config } from "../Config";
import { ExchangeError } from "../Exchange";
import type { Project } from "../Project";
import { index, lookup, type State } from "../Translation";
import * as Files from "./internal/files";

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

const TextsJson = Schema.fromJsonString(Texts, { space: 2 });
const encodeTexts = Schema.encodeEffect(TextsJson);
const decodeTexts = Schema.decodeEffect(TextsJson);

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
  yield* Files.checkOutput(root, config, files);
  const sources = Files.translatable(project);
  const indexed = index(project.translations);
  const translated = Array.map(Files.targetsOf(config), (locale) => ({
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
    ({ locale, texts }) =>
      encodeTexts(texts).pipe(
        Effect.mapError((error) => new ExchangeError({ details: `${locale}: ${error.message}` })),
        Effect.flatMap((json) => Files.save(root, files, locale, `${json}\n`)),
      ),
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
  const [sourceFiles] = yield* Files.openAll(root, files, [project.sourceLocale], decodeTexts);
  const [found, missing] = yield* Files.openAll(root, files, Files.targetsOf(config), decodeTexts);
  const notes = yield* Files.missingNotes(files, missing, found);
  const sourceOf = (id: string): Option.Option<string> =>
    Option.filter(
      Option.flatMap(Array.head(sourceFiles), ({ content }) => Record.get(content, id)),
      String.isNonEmpty,
    );
  const merged = Files.merge(
    project,
    state,
    Array.flatMap(found, ({ locale, file, content }) =>
      Array.map(Record.toEntries(content), ([id, text]): Files.Incoming => ({
        locale,
        file,
        id,
        text,
        state: Option.none(),
        source: sourceOf(id),
        isStale: false,
      })),
    ),
  );

  return { ...merged, notes: [...notes, ...merged.notes] } satisfies Files.Imported;
});
