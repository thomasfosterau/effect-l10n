/**
 * `effect-l10n export` and `import` in one of the config's exchange
 * formats: a file per target locale with each message, its translation and
 * its state, for translation tools.
 *
 * @since 0.3.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import type { Config } from "../Config";
import { ExchangeError, type Format, type Reading, type Unit } from "../Exchange";
import { join, split } from "../internal/exchange";
import { staleIn } from "../internal/stale";
import type { Locale } from "../Locale";
import { serialize } from "../messageformat/Serializer";
import type { Project } from "../Project";
import { index, lookup } from "../Translation";
import type { Exported, ReadOptions } from "./Flat";
import * as Files from "./internal/files";
import type { Note } from "./Migrate";

/**
 * The format `files` are in, by their extension: one of the config's, or
 * none for flat JSON. Fails for an extension that is neither.
 *
 * @category exchanging
 * @since 0.3.0
 */
export const formatOf = (
  config: Config,
  files: string,
): Effect.Effect<Option.Option<Format>, ExchangeError> => {
  const format = Array.findFirst(config.exchange, ({ extensions }) =>
    Array.some(extensions, (extension) => files.endsWith(extension)),
  );
  return Option.isSome(format) || files.endsWith(".json")
    ? Effect.succeed(format)
    : Effect.fail(
        new ExchangeError({
          details: `\`${files}\` isn't flat JSON (\`.json\`) or a format in the config's \`exchange\``,
        }),
      );
};

/**
 * Writes a file for each locale but the source, with every message to
 * translate, whether or not the locale has a translation of it.
 *
 * @category exchanging
 * @since 0.3.0
 */
export const write = Effect.fn("Documents.write")(function* (
  root: string,
  config: Config,
  project: Project,
  format: Format,
  files: string,
) {
  yield* Files.checkOutput(root, config, files);
  const sources = Files.translatable(project);
  const indexed = index(project.translations);
  const isStale = staleIn(project, sources);
  const descriptions = Record.fromEntries(
    Array.filterMap(project.messages, ({ id, message }) =>
      message.description === undefined
        ? Result.failVoid
        : Result.succeed([id, message.description] as const),
    ),
  );
  const documents = Array.map(Files.targetsOf(config), (locale) => ({
    sourceLocale: project.sourceLocale,
    locale,
    units: Array.map(sources, (source) =>
      split({
        source,
        description: Record.get(descriptions, source.id),
        locale,
        translation: lookup(indexed, locale, source.id),
        isStale: isStale(locale, source.id),
        inherited: Files.inheritedText(
          project,
          (parent) =>
            Option.map(lookup(indexed, parent, source.id), (translation) => translation.source),
          locale,
        ),
      }),
    ),
  }));
  const written = yield* Effect.forEach(
    documents,
    (document) =>
      format.write(document).pipe(
        Effect.mapError(
          (error) => new ExchangeError({ details: `${document.locale}: ${error.details}` }),
        ),
        Effect.flatMap((text) => Files.save(root, files, document.locale, text)),
      ),
    { concurrency: 1 },
  );

  return {
    messages: sources.length,
    translations: Array.reduce(
      documents,
      0,
      (total, { locale }) =>
        total + Array.countBy(sources, ({ id }) => Option.isSome(lookup(indexed, locale, id))),
    ),
    files: written,
  } satisfies Exported;
});

const sameLocale = (first: string, second: string): boolean =>
  first.replaceAll("_", "-").toLowerCase() === second.replaceAll("_", "-").toLowerCase();

/** A locale's file, checked to be from this project and for that locale. */
const checkLocales = (
  project: Project,
  {
    locale,
    file,
    content,
  }: { readonly locale: Locale; readonly file: string; readonly content: Reading },
): Effect.Effect<void, ExchangeError> =>
  !sameLocale(content.sourceLocale, project.sourceLocale)
    ? Effect.fail(
        new ExchangeError({
          details: `${file}: it translates from ${content.sourceLocale}, but the project is written in ${project.sourceLocale}`,
        }),
      )
    : !sameLocale(content.locale, locale)
      ? Effect.fail(
          new ExchangeError({
            details: `${file}: it translates into ${content.locale}, not ${locale}`,
          }),
        )
      : Effect.void;

const incomingOf =
  (locale: Locale, file: string) =>
  (unit: Unit): Result.Result<Files.Incoming, Note> =>
    Result.mapBoth(join(unit), {
      onFailure: (details): Note => ({
        severity: "error",
        file,
        details: `${unit.id}: ${details}`,
      }),
      onSuccess: (joined): Files.Incoming => ({
        locale,
        file,
        id: unit.id,
        text: Option.match(joined, {
          onNone: () => "",
          onSome: ({ message }) => serialize(message),
        }),
        state: Option.flatMap(joined, ({ state }) => state),
        source: Option.some(unit.source),
        isStale: unit.isStale,
      }),
    });

/**
 * Reads the files back. A new or changed translation takes the state its
 * file gives, or else `state`; one whose text is the same keeps its own,
 * unless the file's is further on, or says that a stale one still fits.
 * Each file says what text its translations were made from. A message a
 * file lacks, or has no translation of, keeps the one it has.
 * `Translator.save` writes the result.
 *
 * @category exchanging
 * @since 0.3.0
 */
export const read = Effect.fn("Documents.read")(function* (
  root: string,
  config: Config,
  project: Project,
  format: Format,
  { files, state }: ReadOptions,
) {
  const [found, missing] = yield* Files.openAll(root, files, Files.targetsOf(config), format.read);
  const notes = yield* Files.missingNotes(files, missing, found);
  yield* Effect.forEach(found, (one) => checkLocales(project, one), {
    concurrency: 1,
    discard: true,
  });
  const [incoming, broken] = Array.partition(
    Array.flatMap(found, ({ locale, file, content }) =>
      Array.map(content.units, incomingOf(locale, file)),
    ),
    (one) => one,
  );
  const merged = Files.merge(project, state, incoming);

  return {
    ...merged,
    notes: [
      ...notes,
      ...Array.flatMap(found, ({ file, content }) =>
        Array.map(content.problems, ({ id, details }): Note => ({
          severity: "error",
          file,
          details: `${id}: ${details}`,
        })),
      ),
      ...broken,
      ...merged.notes,
    ],
  } satisfies Files.Imported;
});
