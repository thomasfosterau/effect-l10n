/**
 * Machine translation: a `Translator` seam the host fills with its own
 * provider, `fill` to draft every missing or stale translation through it,
 * `review` to record a person's review of what is there, `sync` to record
 * what each translation was made from, and `save` to write any of them into
 * the project's JSON translation files.
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Struct from "effect/Struct";
import { MessageId } from "./Catalog";
import { type Diagnostic, Reason, report, TranslatorFailed } from "./Diagnostic";
import type { Instructions } from "./Config";
import { optionalKey } from "./internal/optional";
import { chainsOf, inModule, partialOf, sourcesOf } from "./internal/projectSources";
import { pluralCategories } from "./internal/selectors";
import type { Locale } from "./Locale";
import type { Message } from "./Message";
import { parseResult } from "./messageformat/Parser";
import type { Project } from "./Project";
import {
  Agent,
  File,
  type FileEntry,
  hashContext,
  hashSource,
  index,
  type Index,
  isUnreviewed,
  resolve,
  type Source,
  review as reviewOne,
  Translation,
  validate,
  validateAll,
} from "./Translation";

/**
 * What to translate. `format` says whether `text` is a MessageFormat 2
 * message, whose placeholders and markup must survive untouched, or plain
 * text, such as a page's content. The notes are the message's own:
 * `description`, `context`, `screenshots` and `tags` say what it is for, and
 * `maxLength` is the most characters the translation may take.
 *
 * @category models
 * @since 0.1.0
 */
export interface Request {
  readonly sourceLocale: string;
  readonly targetLocale: string;
  readonly text: string;
  readonly format: "messageformat" | "text";
  readonly messageId?: string;
  readonly description?: string;
  readonly context?: string;
  readonly maxLength?: number;
  /** Paths or URLs of screenshots showing the message. */
  readonly screenshots?: ReadonlyArray<string>;
  readonly tags?: ReadonlyArray<string>;
  /** Each variable the message selects a plural by, and the categories the target language needs a variant for. */
  readonly plurals?: ReadonlyArray<{
    readonly variable: string;
    readonly categories: ReadonlyArray<string>;
  }>;
  /** The translation being replaced, made from an earlier version of the text. */
  readonly previous?: string;
  /** The project's own guidance for the target locale, such as its tone or glossary. */
  readonly instructions?: string;
}

/**
 * A translator's answer: the translated text, and the provider and exact
 * model that wrote it.
 *
 * @category models
 * @since 0.1.0
 */
export interface Reply {
  readonly text: string;
  readonly agent: Agent;
}

/**
 * The translator couldn't translate a request.
 *
 * @category errors
 * @since 0.1.0
 */
export class TranslatorError extends Schema.TaggedError<
  TranslatorError,
  { readonly brand: unique symbol }
>()("TranslatorError", { details: Schema.String }) {
  /** effect-l10n's name for this error. */
  readonly code = "translator-error";
  override get message(): string {
    return this.details;
  }
}

/**
 * The translator: one provider, such as a language model over
 * `effect/unstable/ai`, used for messages and for content alike.
 * effect-l10n ships none; the host provides it, or names it as the config's
 * `translator` for the CLI.
 *
 * @category services
 * @since 0.1.0
 */
export class Translator extends Context.Service<
  Translator,
  { readonly translate: (request: Request) => Effect.Effect<Reply, TranslatorError> }
>()("@thomasfosterau/effect-l10n/Translator") {}

/**
 * A machine translation of plain text outside a catalog, such as a page's
 * content, with the agent that wrote it and when.
 *
 * @category models
 * @since 0.1.0
 */
export interface Draft {
  readonly text: string;
  readonly agent: Agent;
  readonly at: DateTime.Utc;
}

/**
 * Translates plain text with the same translator and notes as messages.
 *
 * @category translation
 * @since 0.1.0
 */
export const translateText = Effect.fn("Translator.translateText")(function* (
  request: Omit<Request, "format">,
) {
  const reply = yield* Translator.use((translator) =>
    translator.translate({ ...request, format: "text" }),
  );
  const at = DateTime.makeUnsafe(yield* Clock.currentTimeMillis);

  return { text: reply.text, agent: reply.agent, at } satisfies Draft;
});

/**
 * A translation the translator should write: a locale with none of a
 * message along its chain, or one whose basis or context changed since (`stale`).
 * `basis` is the text to translate from: the source message, or for a
 * partial locale the text its chain would otherwise give.
 *
 * @category models
 * @since 0.1.0
 */
export interface Gap {
  readonly kind: "missing" | "stale";
  readonly messageId: MessageId;
  readonly locale: Locale;
  readonly source: Source;
  readonly basis: string;
  /** The stale translation a draft would replace. */
  readonly previous?: Translation;
}

/** Translations a person has worked on, which a draft never replaces. */
const isProtected = (translation: Translation): boolean =>
  inModule(translation) ||
  translation.state === "translated" ||
  translation.state === "reviewed" ||
  translation.state === "final";

/** The text `locale`'s translation of `source` is made from. */
const basisOf = (project: Project, indexed: Index, source: Source, locale: string): string => {
  if (!Array.contains(partialOf(project), locale)) return source.source;
  const parents = Array.filter(
    Array.drop(
      Option.getOrElse(Record.get(chainsOf(project), locale), () => [locale]),
      1,
    ),
    (parent) => parent !== project.sourceLocale,
  );
  return Option.match(resolve(indexed, source.id, parents), {
    onNone: () => source.source,
    onSome: (parent) => parent.source,
  });
};

/**
 * Every missing and stale translation in the served locales (all but the
 * source, or only `locales`), as the project's own validation finds them.
 * Messages marked `doNotTranslate` are never missing, and a stale
 * translation a person has worked on (`translated`, `reviewed`, `final`, or
 * any in a TypeScript module) is left for them.
 *
 * @category translation
 * @since 0.1.0
 */
export const gaps = (project: Project, locales?: ReadonlyArray<string>): ReadonlyArray<Gap> => {
  const sources = sourcesOf(project);
  const byId = Record.fromEntries(Array.map(sources, (source) => [source.id, source]));
  const indexed = index(project.translations);
  const wanted = (locale: string) =>
    locale !== project.sourceLocale && (locales === undefined || Array.contains(locales, locale));
  const chains = Record.filter(project.fallbacks, (_, locale) => wanted(locale));
  const found = validateAll(sources, project.translations, {
    sourceLocale: project.sourceLocale,
    chains,
    partial: partialOf(project),
  });
  const flagged = Array.filterMap(found, (diagnostic) =>
    Reason.isAnyOf(["MissingTranslation", "StaleTranslation"])(diagnostic.reason) &&
    diagnostic.messageId !== undefined &&
    diagnostic.locale !== undefined &&
    wanted(diagnostic.locale)
      ? Result.succeed({
          kind: Reason.guards.MissingTranslation(diagnostic.reason)
            ? ("missing" as const)
            : ("stale" as const),
          messageId: diagnostic.messageId,
          locale: diagnostic.locale,
        })
      : Result.failVoid,
  );
  // A translation marked stale by hand is stale whatever its hash says.
  const marked = Array.filterMap(project.translations, (translation) =>
    translation.state === "stale" && wanted(translation.locale)
      ? Result.succeed({
          kind: "stale" as const,
          messageId: translation.messageId,
          locale: translation.locale,
        })
      : Result.failVoid,
  );
  const unique = Array.dedupeWith(
    [...flagged, ...marked],
    (left, right) => left.messageId === right.messageId && left.locale === right.locale,
  );
  return Array.filterMap(unique, ({ kind, messageId, locale: tag }) =>
    Option.match(
      Option.all([
        Record.get(byId, messageId),
        Schema.decodeOption(MessageId)(messageId),
        Array.findFirst(project.locales, (locale) => locale === tag),
      ]),
      {
        onNone: () => Result.failVoid,
        onSome: ([source, id, locale]) => {
          const existing = Option.flatMap(Record.get(indexed, locale), (byMessage) =>
            Record.get(byMessage, messageId),
          );
          return source.doNotTranslate || (kind === "stale" && Option.exists(existing, isProtected))
            ? Result.failVoid
            : Result.succeed({
                kind,
                messageId: id,
                locale,
                source,
                basis: basisOf(project, indexed, source, locale),
                ...optionalKey("previous", existing),
              });
        },
      },
    ),
  );
};

/**
 * What {@link fill} made: the drafts that passed validation, and findings
 * about the ones that didn't, or that the translator couldn't write.
 *
 * @category models
 * @since 0.1.0
 */
export interface Filled {
  readonly drafts: ReadonlyArray<Translation>;
  readonly diagnostics: ReadonlyArray<Diagnostic>;
}

/**
 * Which gaps to fill, and how: only `locales`, with at most `concurrency`
 * requests in flight (4 by default), each carrying the project's
 * `instructions` for its locale.
 *
 * @category models
 * @since 0.3.0
 */
export interface FillOptions {
  readonly locales?: ReadonlyArray<string>;
  readonly concurrency?: number;
  readonly instructions?: Instructions;
}

/** The project's instructions for `locale`: those for every locale, then its own. */
const instructionsFor = (instructions: Instructions, locale: string): Option.Option<string> => {
  const { all, locales = {} } = Predicate.isString(instructions)
    ? { all: instructions }
    : instructions;
  const parts = Array.getSomes([Option.fromUndefinedOr(all), Record.get(locales, locale)]);
  return Array.isReadonlyArrayNonEmpty(parts)
    ? Option.some(Array.join(parts, "\n\n"))
    : Option.none();
};

const requestOf = (
  project: Project,
  gap: Gap,
  note: Option.Option<Message>,
  instructions: Option.Option<string>,
): Request => {
  return {
    sourceLocale: project.sourceLocale,
    targetLocale: gap.locale,
    text: gap.basis,
    format: "messageformat",
    messageId: gap.source.id,
    ...optionalKey(
      "description",
      Option.flatMapNullishOr(note, (message) => message.description),
    ),
    ...optionalKey(
      "context",
      Option.flatMapNullishOr(note, (message) => message.context),
    ),
    ...optionalKey("maxLength", Option.fromUndefinedOr(gap.source.maxLength)),
    ...optionalKey(
      "screenshots",
      Option.filter(
        Option.flatMapNullishOr(note, (message) => message.screenshots),
        Array.isReadonlyArrayNonEmpty,
      ),
    ),
    ...optionalKey(
      "tags",
      Option.filter(
        Option.flatMapNullishOr(note, (message) => message.tags),
        Array.isReadonlyArrayNonEmpty,
      ),
    ),
    ...optionalKey(
      "plurals",
      Option.liftPredicate(
        pluralCategories(gap.source.message, gap.locale),
        Array.isReadonlyArrayNonEmpty,
      ),
    ),
    ...optionalKey(
      "previous",
      Option.map(Option.fromUndefinedOr(gap.previous), (translation) => translation.source),
    ),
    ...optionalKey("instructions", instructions),
  };
};

/** Drafts one gap of `project`, or gives the findings that say why it has no draft. */
const filler = (translator: Translator["Service"], project: Project, options: FillOptions) => {
  const notes = Record.fromEntries(
    Array.map(project.messages, (message) => [message.id, message.message] as const),
  );
  const instructions = Option.fromUndefinedOr(options.instructions);
  return (gap: Gap): Effect.Effect<Filled> =>
    Effect.zipWith(
      translator.translate(
        requestOf(
          project,
          gap,
          Record.get(notes, gap.source.id),
          Option.flatMap(instructions, (each) => instructionsFor(each, gap.locale)),
        ),
      ),
      Clock.currentTimeMillis,
      (reply, now) => draftOf(gap, reply, now),
    ).pipe(
      Effect.catchTag("TranslatorError", (error) =>
        Effect.succeed({
          drafts: [],
          diagnostics: Option.toArray(
            report({}, "error", new TranslatorFailed({ details: error.details }), {
              messageId: gap.source.id,
              locale: gap.locale,
            }),
          ),
        }),
      ),
    );
};

/**
 * Asks the translator for every {@link gaps} entry and checks each reply
 * like any translation: a reply that isn't valid MessageFormat 2, or reads
 * a variable or selector its source doesn't, is dropped with its findings.
 * The rest are drafts in state `new`, with their basis's `sourceHash`,
 * the message's `contextHash` and their origin: the agent and the time.
 *
 * @category translation
 * @since 0.1.0
 */
export const fill = Effect.fn("Translator.fill")(function* (
  project: Project,
  options: FillOptions = {},
) {
  const translator = yield* Translator;
  const results = yield* Effect.forEach(
    gaps(project, options.locales),
    filler(translator, project, options),
    { concurrency: options.concurrency ?? 4 },
  );

  return {
    drafts: Array.flatMap(results, (result) => result.drafts),
    diagnostics: Array.flatMap(results, (result) => result.diagnostics),
  } satisfies Filled;
});

/**
 * As {@link fill}, one gap at a time as each reply arrives, so that a run
 * that stops part-way keeps what it has: `save` each before the next.
 *
 * @category translation
 * @since 0.3.0
 */
export const fillStream = (
  project: Project,
  options: FillOptions = {},
): Stream.Stream<Filled, never, Translator> =>
  Stream.unwrap(
    Translator.useSync((translator) =>
      Stream.fromIterable(gaps(project, options.locales)).pipe(
        Stream.mapEffect(filler(translator, project, options), {
          concurrency: options.concurrency ?? 4,
          unordered: true,
        }),
      ),
    ),
  );

const draftOf = (gap: Gap, reply: Reply, now: number): Filled => {
  const location = { messageId: gap.source.id, locale: gap.locale };
  return Result.match(parseResult(reply.text), {
    onFailure: (error) => ({
      drafts: [],
      diagnostics: Option.toArray(report({}, "error", error.reason, location)),
    }),
    onSuccess: (message) => {
      const draft = new Translation({
        messageId: gap.messageId,
        locale: gap.locale,
        source: reply.text,
        message,
        state: "new",
        sourceHash: hashSource(gap.basis),
        contextHash: hashContext(gap.source.context),
        origin: { agent: reply.agent, at: DateTime.makeUnsafe(now) },
        ...optionalKey("file", Option.fromUndefinedOr(gap.previous?.file)),
      });
      const diagnostics = validate(gap.source, draft, {}, gap.basis);
      const rejected = Array.some(diagnostics, (diagnostic) => diagnostic.severity === "error");
      return { drafts: rejected ? [] : [draft], diagnostics };
    },
  });
};

/**
 * Which translations {@link review} records, all of them unless narrowed, and
 * who reviewed them.
 *
 * @category models
 * @since 0.3.0
 */
export interface ReviewOptions {
  /** Who reviewed them, as the project names people. */
  readonly by: string;
  /** Only these messages, by ID. */
  readonly messageIds?: ReadonlyArray<string>;
  /** Only these locales. */
  readonly locales?: ReadonlyArray<string>;
  /** Only translations read from these files, relative to the translations directory. */
  readonly files?: ReadonlyArray<string>;
}

/**
 * What {@link review} did: the translations it chose from, those it
 * reviewed, and the errors that kept others from being reviewed.
 *
 * @category models
 * @since 0.3.0
 */
export interface Reviewed {
  readonly matched: ReadonlyArray<Translation>;
  readonly reviewed: ReadonlyArray<Translation>;
  readonly diagnostics: ReadonlyArray<Diagnostic>;
}

const isAmong = (value: string, wanted: Option.Option<ReadonlyArray<string>>): boolean =>
  Option.match(wanted, { onNone: () => true, onSome: Array.contains(value) });

/**
 * Records a person's review of a project's translations, as they are: each
 * becomes `reviewed` against the source message and context of today, so one
 * that was stale is current. One already `reviewed` or `final` and current is
 * left alone, as is one in a TypeScript module or of a message that is gone.
 * One with an error, such as an unknown variable, isn't reviewed. {@link save}
 * writes the result.
 *
 * @category workflow
 * @since 0.3.0
 */
export const review = Effect.fn("Translator.review")(function* (
  project: Project,
  options: ReviewOptions,
): Effect.fn.Return<Reviewed> {
  const at = DateTime.makeUnsafe(yield* Clock.currentTimeMillis);

  const byId = Record.fromEntries(
    Array.map(sourcesOf(project), (source) => [source.id, source] as const),
  );
  const indexed = index(project.translations);
  const [messageIds, locales, files] = [
    Option.fromUndefinedOr(options.messageIds),
    Option.fromUndefinedOr(options.locales),
    Option.fromUndefinedOr(options.files),
  ];
  const matched = Array.filter(
    project.translations,
    (translation) =>
      translation.file !== undefined &&
      !inModule(translation) &&
      isAmong(translation.messageId, messageIds) &&
      isAmong(translation.locale, locales) &&
      isAmong(translation.file, files),
  );
  const results = Array.filterMap(matched, (translation) =>
    Option.match(Record.get(byId, translation.messageId), {
      onNone: () => Result.failVoid,
      onSome: (source) => {
        const basis = basisOf(project, indexed, source, translation.locale);
        const found = validate(source, translation, {}, basis);
        const errors = Array.filter(found, (diagnostic) => diagnostic.severity === "error");
        const isSettled =
          !isUnreviewed(translation) &&
          translation.state !== "translated" &&
          !Array.some(found, (diagnostic) => Reason.guards.StaleTranslation(diagnostic.reason));
        if (isSettled) return Result.failVoid;
        return Result.succeed({
          errors,
          reviewed: Array.isReadonlyArrayNonEmpty(errors)
            ? Option.none()
            : Option.map(
                Result.getSuccess(reviewOne(translation, { by: options.by, at })),
                (each) =>
                  new Translation(
                    Struct.assign(each, {
                      sourceHash: hashSource(basis),
                      contextHash: hashContext(source.context),
                    }),
                  ),
              ),
        });
      },
    }),
  );
  return {
    matched,
    reviewed: Array.getSomes(Array.map(results, (each) => each.reviewed)),
    diagnostics: Array.flatMap(results, (each) => each.errors),
  };
});

const FileJson = Schema.fromJsonString(File, { space: 2 });
const encodeFile = Schema.encodeEffect(FileJson);
const decodeFile = Schema.decodeUnknownEffect(FileJson);

const entryOf = (translation: Translation): FileEntry => ({
  source: translation.source,
  // A state the file doesn't record means nobody has vouched for the text, so it stays unrecorded.
  ...optionalKey(
    "state",
    Option.liftPredicate(translation.state, () => translation.assumedState !== true),
  ),
  ...optionalKey("sourceHash", Option.fromUndefinedOr(translation.sourceHash)),
  ...optionalKey("contextHash", Option.fromUndefinedOr(translation.contextHash)),
  ...optionalKey("origin", Option.fromUndefinedOr(translation.origin)),
});

/**
 * A JSON translation file couldn't be read or written.
 *
 * @category errors
 * @since 0.1.0
 */
export class SaveError extends Schema.TaggedError<SaveError, { readonly brand: unique symbol }>()(
  "SaveError",
  { file: Schema.String, details: Schema.String },
) {
  /** effect-l10n's name for this error. */
  readonly code = "save-error";
  override get message(): string {
    return `${this.file}: ${this.details}`;
  }
}

/** Rewrites the JSON translation file `name` in `dir`, or a new one, with its messages in order. */
const rewrite = Effect.fnUntraced(function* (
  dir: string,
  name: string,
  locale: string,
  update: (messages: File["messages"]) => File["messages"],
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(dir, name);
  return yield* Effect.gen(function* () {
    const existing = (yield* fs.exists(file))
      ? yield* decodeFile(yield* fs.readFileString(file))
      : { messages: {} };
    const messages = Record.fromEntries(
      Array.sort(
        Record.toEntries(update(existing.messages)),
        Order.mapInput(Order.String, ([id]: readonly [string, unknown]) => id),
      ),
    );
    const json = yield* encodeFile({ ...existing, locale, messages });
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    yield* fs.writeFileString(file, `${json}\n`);

    return file;
  }).pipe(
    Effect.mapError(
      (error: { readonly message: string }) => new SaveError({ file, details: error.message }),
    ),
  );
});

const rewriteEach = (
  translations: ReadonlyArray<Translation>,
  dir: string,
  update: (
    messages: File["messages"],
    group: Array.NonEmptyReadonlyArray<Translation>,
  ) => File["messages"],
) =>
  Effect.forEach(
    Array.sort(
      Record.toEntries(
        Array.groupBy(translations, (translation) =>
          translation.file === undefined || inModule(translation)
            ? `${translation.locale}.json`
            : translation.file,
        ),
      ),
      Order.mapInput(Order.String, ([name]: readonly [string, unknown]) => name),
    ),
    ([name, group]) =>
      rewrite(dir, name, Array.headNonEmpty(group).locale, (messages) => update(messages, group)),
    { concurrency: 1 },
  );

/**
 * Writes translations, such as {@link fill}'s drafts or reviewed ones, into
 * the JSON file under `dir` each was read from, or `<dir>/<locale>.json` for
 * a new one, keeping the file's other messages and replacing those it is
 * given. Returns the files written.
 *
 * @category files
 * @since 0.1.0
 */
export const save = Effect.fn("Translator.save")(function* (
  translations: ReadonlyArray<Translation>,
  dir: string,
) {
  return yield* rewriteEach(translations, dir, (messages, group) => ({
    ...messages,
    ...Record.fromEntries(
      Array.map(group, (translation) => [translation.messageId, entryOf(translation)] as const),
    ),
  }));
});

/**
 * Deletes translations, such as {@link sync}'s `orphans`, from the JSON
 * files under `dir` they were read from, and returns the files written. Any
 * in a TypeScript module is left alone.
 *
 * @category files
 * @since 0.3.0
 */
export const remove = Effect.fn("Translator.remove")(function* (
  translations: ReadonlyArray<Translation>,
  dir: string,
) {
  const inFiles = Array.filter(
    translations,
    (translation) => translation.file !== undefined && !inModule(translation),
  );
  return yield* rewriteEach(inFiles, dir, (messages, group) =>
    Record.filter(
      messages,
      (_, id) => !Array.some(group, (translation) => translation.messageId === id),
    ),
  );
});

/**
 * What {@link sync} found: translations to {@link save} with the hashes
 * their files lack, and those whose message is gone.
 *
 * @category models
 * @since 0.3.0
 */
export interface Synced {
  readonly recorded: ReadonlyArray<Translation>;
  readonly orphans: ReadonlyArray<Translation>;
}

/**
 * Compares a project's translations with its messages. A translation that
 * has no hash of its source text or context gets today's, which it counts
 * as made from already, so that a later change shows it as stale. Its state
 * stays as it is, and so do hashes it has. One in a TypeScript module can't
 * record any.
 *
 * @category workflow
 * @since 0.3.0
 */
export const sync = (project: Project): Synced => {
  const byId = Record.fromEntries(
    Array.map(sourcesOf(project), (source) => [source.id, source] as const),
  );
  const ids = HashSet.fromIterable(Array.map(project.messages, (message) => message.id));
  const indexed = index(project.translations);
  const stored = Array.filter(
    project.translations,
    (translation) => translation.file !== undefined,
  );
  return {
    recorded: Array.filterMap(stored, (translation) => {
      const { sourceHash, contextHash, locale, messageId } = translation;
      const hasBoth = sourceHash !== undefined && contextHash !== undefined;
      return Result.fromOption(
        Option.map(
          Option.filter(Record.get(byId, messageId), () => !hasBoth && !inModule(translation)),
          (source) =>
            new Translation(
              Struct.assign(translation, {
                sourceHash: sourceHash ?? hashSource(basisOf(project, indexed, source, locale)),
                contextHash: contextHash ?? hashContext(source.context),
              }),
            ),
        ),
        () => messageId,
      );
    }),
    orphans: Array.filter(stored, (translation) => !HashSet.has(ids, translation.messageId)),
  };
};
