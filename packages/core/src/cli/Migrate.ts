/**
 * `effect-l10n migrate`: reads another library's message files into the
 * project, the source locale's as a TypeScript catalog and the others' as
 * translation files.
 *
 * @since 0.3.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { MessageId } from "../Catalog";
import { type Config } from "../Config";
import * as FormatJs from "../interchange/FormatJs";
import * as I18next from "../interchange/I18next";
import { type Entry, idOf, type Imported } from "../interchange/Import";
import * as Paraglide from "../interchange/Paraglide";
import { optionalKey } from "../internal/optional";
import { type Locale } from "../Locale";
import { serialize } from "../messageformat/Serializer";
import type { Project } from "../Project";
import { hashSource, Translation } from "../Translation";
import * as Translator from "../Translator";

/**
 * A library whose files `migrate` reads.
 *
 * @category models
 * @since 0.3.0
 */
export const Library = Schema.Literals(["formatjs", "paraglide", "i18next"]);

/**
 * @category models
 * @since 0.3.0
 */
export type Library = typeof Library.Type;

/**
 * What to migrate.
 *
 * - `from`: the library the files are for.
 * - `files`: where they are, relative to the project root, such as
 *   `locales/{locale}/{namespace}.json`.
 * - `contexts`: the contexts an i18next app passes.
 * - `catalog`: the catalog file to write, relative to the project root.
 * - `force`: replace that file, and translations the project already has.
 * - `dryRun`: write nothing.
 *
 * @category models
 * @since 0.3.0
 */
export interface Options {
  readonly from: Library;
  readonly files: string;
  readonly contexts: ReadonlyArray<string>;
  readonly catalog: Option.Option<string>;
  readonly force: boolean;
  readonly dryRun: boolean;
}

/**
 * Something about one message: `error` when it wasn't imported.
 *
 * @category models
 * @since 0.3.0
 */
export interface Note {
  readonly severity: "error" | "warning";
  readonly file: string;
  readonly details: string;
}

/**
 * What a migration did.
 *
 * @category models
 * @since 0.3.0
 */
export interface Migrated {
  readonly messages: number;
  readonly translations: number;
  readonly notes: ReadonlyArray<Note>;
  /** The files written, or with `dryRun` none. */
  readonly files: ReadonlyArray<string>;
}

/**
 * Nothing was migrated: the files or the catalog's path won't do.
 *
 * @category errors
 * @since 0.3.0
 */
export class MigrateError extends Schema.TaggedError<
  MigrateError,
  { readonly brand: unique symbol }
>()("MigrateError", { details: Schema.String }) {
  override get message(): string {
    return this.details;
  }
}

const quote = Schema.encodeSync(Schema.fromJsonString(Schema.String));

/** A message's text as a TypeScript literal, on its own lines if it has several. */
const literalOf = (text: string): string =>
  text.includes("\n") ? `\`${text.replaceAll(/[\\`]|\$\{/g, String.raw`\$&`)}\`` : quote(text);

/** A message to write, and the rest of the path it goes at. */
interface Placed {
  readonly path: ReadonlyArray<string>;
  readonly entry: Entry;
}

const messageText = ({ id, message, description }: Entry, explicit: boolean): string => {
  const options = Array.getSomes([
    Option.liftPredicate(`id: ${quote(id)}`, () => explicit),
    Option.map(Option.fromUndefinedOr(description), (text) => `description: ${quote(text)}`),
  ]);
  const source = literalOf(serialize(message));
  return Array.match(options, {
    onEmpty: () => `Message.make(${source})`,
    onNonEmpty: (some) => `Message.make(${source}, { ${Array.join(some, ", ")} })`,
  });
};

const treeText = (placed: ReadonlyArray<Placed>, indent: string): string => {
  const groups = Array.groupBy(placed, ({ path }) => path[0] ?? "");
  const freeName = (name: string): string =>
    Record.has(groups, name) ? freeName(`${name}_`) : name;
  const lines = Array.flatMap(Record.toEntries(groups), ([name, group]) => {
    const [leaves, inner] = Array.partition(group, (one) =>
      one.path.length === 1
        ? Result.succeed(one.entry)
        : Result.fail({ ...one, path: Array.drop(one.path, 1) }),
    );
    // A message can't share its name with a namespace, so it says its ID.
    const shared = Array.isReadonlyArrayNonEmpty(inner);
    return [
      ...Array.map(
        leaves,
        (entry) => `${shared ? freeName(`${name}_`) : name}: ${messageText(entry, shared)},`,
      ),
      ...(shared ? [`${name}: ${treeText(inner, `${indent}  `)},`] : []),
    ];
  });
  return Array.join(["{", ...Array.map(lines, (line) => `${indent}  ${line}`), `${indent}}`], "\n");
};

/**
 * A catalog module with the messages, nested by the parts of their IDs.
 *
 * @category writing
 * @since 0.3.0
 */
export const catalogText = (entries: ReadonlyArray<Entry>): string => {
  const tree = treeText(
    Array.map(entries, (entry) => ({ path: entry.id.split("."), entry })),
    "",
  );
  return `import * as Catalog from "@thomasfosterau/effect-l10n/Catalog";
import * as Message from "@thomasfosterau/effect-l10n/Message";

export default Catalog.make(${tree});
`;
};

/** The first catalog pattern's file named `migrated`: `src/migrated.messages.ts`. */
const defaultCatalog = (config: Config): Option.Option<string> =>
  Option.filter(
    Option.map(Array.head(config.catalogs), (pattern) =>
      pattern.replace("**/", "").replace("*", "migrated"),
    ),
    (file) => !/[*?{}[\]!()]/.test(file),
  );

const localePart = "{locale}";
const namespacePart = "{namespace}";

/** A file to read, and what its keys go under. */
interface Found {
  readonly file: string;
  readonly namespace: string;
}

/** i18next's namespace for keys that name none. */
const defaultNamespace = "translation";

/** The files a pattern names for a locale, whose name in it may have `_` for `-`. */
const filesOf = Effect.fnUntraced(function* (root: string, pattern: string, locale: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const named = Effect.fnUntraced(function* (tag: string) {
    const files = pattern.replaceAll(localePart, tag);
    if (!files.includes(namespacePart)) {
      const exists = yield* fs.exists(path.join(root, files));
      return exists ? [{ file: files, namespace: "" }] : [];
    }
    const [before = "", after = ""] = files.split(namespacePart);
    const matched = yield* fs.glob(`${before}**/*${after}`, { root });

    return Array.map(Array.sort(matched, Order.String), (file): Found => ({
      file,
      namespace: file.slice(before.length, file.length - after.length).replaceAll(/[\\/]/g, "."),
    }));
  });
  const found = yield* Effect.forEach(Array.dedupe([locale, locale.replaceAll("-", "_")]), named, {
    concurrency: 1,
  }).pipe(Effect.mapError((error) => new MigrateError({ details: error.message })));

  return Option.getOrElse(Array.findFirst(found, Array.isReadonlyArrayNonEmpty), () => []);
});

const read = ({ from, contexts }: Options, locale: string, text: string) =>
  Match.value(from).pipe(
    Match.when("formatjs", () => FormatJs.read(text)),
    Match.when("paraglide", () => Paraglide.read(text)),
    Match.when("i18next", () => I18next.read(text, { locale, contexts })),
    Match.exhaustive,
  );

/** A file's messages, with its namespace in their IDs. */
interface LocaleFile extends Imported {
  readonly file: string;
}

const readLocale = Effect.fnUntraced(function* (root: string, options: Options, locale: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return yield* Effect.forEach(
    yield* filesOf(root, options.files, locale),
    ({ file, namespace }) =>
      fs.readFileString(path.join(root, file)).pipe(
        Effect.flatMap((text) => read(options, locale, text)),
        Effect.mapError((error) => new MigrateError({ details: `${file}: ${error.message}` })),
        Effect.map(({ entries, failures }): LocaleFile => {
          const prefix =
            namespace === "" || namespace === defaultNamespace ? "" : `${idOf(namespace)}.`;
          return {
            file,
            failures,
            entries: Array.map(entries, (entry) => ({ ...entry, id: `${prefix}${entry.id}` })),
          };
        }),
      ),
    { concurrency: 8 },
  );
});

/** A message with the file it is from. */
interface Sourced {
  readonly file: string;
  readonly entry: Entry;
}

const notesOf = (files: ReadonlyArray<LocaleFile>): ReadonlyArray<Note> =>
  Array.flatMap(files, ({ file, entries, failures }) => [
    ...Array.map(failures, (failure): Note => ({
      severity: "error",
      file,
      details: failure.message,
    })),
    ...Array.flatMap(entries, ({ key, warnings }) =>
      Array.map(warnings, (warning): Note => ({
        severity: "warning",
        file,
        details: `${key}: ${warning}`,
      })),
    ),
  ]);

/** The messages whose ID nothing has yet, and a note for each of the others. */
const pick = (
  files: ReadonlyArray<LocaleFile>,
  taken: (id: string) => Option.Option<Pick<Note, "severity" | "details">>,
): readonly [ReadonlyArray<Entry>, ReadonlyArray<Note>] => {
  const all = Array.flatMap(files, ({ file, entries }) =>
    Array.map(entries, (entry): Sourced => ({ file, entry })),
  );
  const firsts = Record.fromEntries(
    Array.map(Array.reverse(all), (one) => [one.entry.id, one] as const),
  );
  return Array.partition(all, (one) => {
    const { file, entry } = one;
    const first = Option.filter(Record.get(firsts, entry.id), (other) => other !== one);
    const problem = Option.orElse(taken(entry.id), () =>
      Option.map(first, (other) => ({
        severity: "error" as const,
        details: `the message ID \`${entry.id}\` is already in ${other.file}`,
      })),
    );
    return Option.match(problem, {
      onNone: () => Result.succeed(entry),
      onSome: ({ severity, details }) =>
        Result.fail<Note>({ severity, file, details: `${entry.key}: ${details}` }),
    });
  });
};

const toTranslation = (
  project: Project,
  locale: Locale,
  { id, message }: Entry,
  sources: Record.ReadonlyRecord<string, string>,
): Translation => {
  // What a variant or a layer translates may be its parent's text, not the source.
  const partial = Record.has(project.variants, locale) || Array.contains(project.layers, locale);
  const sourceHash: Option.Option<string> = partial
    ? Option.none()
    : Option.map(Record.get(sources, id), hashSource);
  return new Translation({
    messageId: MessageId.make(id),
    locale,
    source: serialize(message),
    message,
    state: "translated",
    ...optionalKey("sourceHash", sourceHash),
  });
};

/**
 * Reads the files for each of the project's locales, and writes the source
 * locale's messages as a catalog and the others' as translations. A
 * translation the project already has is kept, unless `force`.
 *
 * @category migrating
 * @since 0.3.0
 */
export const run = Effect.fn("Migrate.run")(function* (
  root: string,
  config: Config,
  project: Project,
  options: Options,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (!options.files.includes(localePart)) {
    return yield* new MigrateError({
      details: `\`${options.files}\` needs ${localePart} where the locale goes`,
    });
  }
  const catalog = yield* Effect.fromOption(
    Option.orElse(options.catalog, () => defaultCatalog(config)),
  ).pipe(
    Effect.mapError(
      () => new MigrateError({ details: "say which catalog to write, with --catalog" }),
    ),
  );
  const failed = (error: { readonly message: string }) =>
    new MigrateError({ details: `${catalog}: ${error.message}` });
  const target = path.join(root, catalog);
  if (!options.force && (yield* fs.exists(target).pipe(Effect.mapError(failed)))) {
    return yield* new MigrateError({
      details: `${catalog} already exists; pass --force to replace it, or --catalog to write another`,
    });
  }

  const sourceFiles = yield* readLocale(root, options, project.sourceLocale);
  if (Array.isReadonlyArrayEmpty(sourceFiles)) {
    return yield* new MigrateError({
      details: `found no file for ${project.sourceLocale}, the source locale, at ${options.files}`,
    });
  }
  const inProject = Record.fromEntries(
    Array.filterMap(project.messages, ({ id, file = "" }) =>
      path.normalize(file) === path.normalize(catalog)
        ? Result.failVoid
        : Result.succeed([id, file] as const),
    ),
  );
  const [messages, notImported] = pick(sourceFiles, (id) =>
    Option.map(Record.get(inProject, id), (file) => ({
      severity: "error" as const,
      details: `the message ID \`${id}\` is already in ${file}`,
    })),
  );
  const sources = Record.fromEntries(
    Array.map(messages, ({ id, message }) => [id, serialize(message)] as const),
  );

  const locales = Array.filter(
    Array.dedupe([...config.locales, ...config.layers]),
    (locale) => locale !== project.sourceLocale,
  );
  const translated = yield* Effect.forEach(
    locales,
    (locale) =>
      Effect.map(readLocale(root, options, locale), (files) => {
        const existing = Array.map(
          Array.filter(project.translations, (translation) => translation.locale === locale),
          ({ messageId }): string => messageId,
        );
        const [entries, notes] = pick(files, (id) => {
          if (!Record.has(sources, id)) {
            return Option.some({ severity: "warning", details: "the source locale lacks it" });
          }
          return !options.force && Array.contains(existing, id)
            ? Option.some({ severity: "warning", details: "the project's translation is kept" })
            : Option.none();
        });
        return {
          translations: Array.map(entries, (entry) =>
            toTranslation(project, locale, entry, sources),
          ),
          notes: [
            ...(Array.isReadonlyArrayEmpty(files)
              ? [
                  {
                    severity: "warning" as const,
                    file: options.files,
                    details: `found no file for ${locale}`,
                  },
                ]
              : []),
            ...notesOf(files),
            ...notes,
          ],
        };
      }),
    { concurrency: 1 },
  );
  const translations = Array.flatMap(translated, (one) => one.translations);
  const result = {
    messages: messages.length,
    translations: translations.length,
    notes: [
      ...notesOf(sourceFiles),
      ...notImported,
      ...Array.flatMap(translated, ({ notes }) => notes),
    ],
  };
  if (options.dryRun) return { ...result, files: [] } satisfies Migrated;
  yield* fs
    .makeDirectory(path.dirname(target), { recursive: true })
    .pipe(
      Effect.andThen(fs.writeFileString(target, catalogText(messages))),
      Effect.mapError(failed),
    );
  const saved = yield* Translator.save(translations, path.join(root, config.translations.dir));

  return {
    ...result,
    files: [catalog, ...Array.map(saved, (file) => path.relative(root, file))],
  } satisfies Migrated;
});
