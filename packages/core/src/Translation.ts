/**
 * Translations: a non-source locale's version of each message, read from
 * interchange files or typed TypeScript modules, and their validation
 * against the source message.
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import type * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Catalog from "./Catalog";
import { MessageId } from "./Catalog";
import {
  type Diagnostic,
  ExtraTranslation,
  MarkupMismatch,
  MissingPluralCategory,
  MissingTranslation,
  MissingVariable,
  report,
  SelectorMismatch,
  type Overrides,
  StaleTranslation,
  TooLong,
  UnknownVariable,
  UnreviewedTranslation,
  Untranslated,
} from "./Diagnostic";
import { optionalKey } from "./internal/optional";
import { hashModel, hashSource as hashSourceText, hashText, isHashOf } from "./internal/sourceHash";
import { pluralType, selectors } from "./internal/selectors";
import { Locale } from "./Locale";
import * as DataModel from "./messageformat/DataModel";
import * as PluralRules from "./messageformat/internal/pluralRules";
import type { IsDoNotTranslate, Params } from "./Message";
import type { MessageFormatError } from "./messageformat/MessageFormatError";
import { parseResult } from "./messageformat/Parser";
import { params, type VariablesOf } from "./messageformat/Params";
import * as Mf from "./Mf";

/**
 * Where a translation is in its workflow. `stale` means its source changed
 * after it was translated.
 *
 * @category models
 * @since 0.1.0
 */
export const State = Schema.Literals(["new", "translated", "reviewed", "final", "stale"]);

/**
 * @category models
 * @since 0.1.0
 */
export type State = typeof State.Type;

/**
 * The machine that wrote a translation: who serves it and the exact model
 * id, such as `{ provider: "anthropic", model: "claude-opus-5-5" }`.
 *
 * @category models
 * @since 0.1.0
 */
export const Agent = Schema.Struct({ provider: Schema.String, model: Schema.String });

/**
 * @category models
 * @since 0.1.0
 */
export type Agent = typeof Agent.Type;

/**
 * A person's review of a machine translation: `reviewed` when they kept it
 * as written, `revised` when they changed it.
 *
 * @category models
 * @since 0.1.0
 */
export const Review = Schema.Struct({
  outcome: Schema.Literals(["reviewed", "revised"]),
  /** Who reviewed it, as the host names people. */
  by: Schema.String,
  at: Schema.DateTimeUtcFromString,
});

/**
 * @category models
 * @since 0.1.0
 */
export type Review = typeof Review.Type;

/**
 * Where a machine translation came from: the agent that wrote it, when, and
 * the review it has had since, if any. A translation without one was
 * written by a person.
 *
 * @category models
 * @since 0.1.0
 */
export const Origin = Schema.Struct({
  agent: Agent,
  at: Schema.DateTimeUtcFromString,
  review: Schema.optionalKey(Review),
});

/**
 * @category models
 * @since 0.1.0
 */
export type Origin = typeof Origin.Type;

/**
 * One message in one locale.
 *
 * @category models
 * @since 0.1.0
 */
export class Translation extends Schema.Class<Translation, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-l10n/Translation",
)({
  messageId: MessageId,
  locale: Locale,
  /** The MessageFormat 2 source. */
  source: Schema.String,
  /** The parsed source. */
  message: DataModel.Message,
  state: State,
  /** Whether its file records no state, so that `state` is only assumed. */
  assumedState: Schema.optionalKey(Schema.Boolean),
  /**
   * {@link hashSource} of the text it was translated from: the source
   * message, or for a partial locale the text its chain would otherwise
   * give. Absent means it was never recorded, and counts as current.
   */
  sourceHash: Schema.optionalKey(Schema.String),
  /**
   * {@link hashContext} of the message's context when it was translated.
   * Absent means it was never recorded, and counts as current.
   */
  contextHash: Schema.optionalKey(Schema.String),
  /** The machine that wrote it, for a machine translation. */
  origin: Schema.optionalKey(Origin),
  /** The file the project loader read it from, relative to the translations directory. */
  file: Schema.optionalKey(Schema.String),
}) {}

/**
 * A stable hash of a source message, stored with its translations to tell
 * when they go stale. It is of the parsed message, so two ways to write the
 * same one, with other spacing or quoting, have the same hash.
 *
 * @category models
 * @since 0.1.0
 */
export const hashSource: (source: string) => string = hashSourceText;

/**
 * A stable hash of a message's context, stored with its translations to
 * tell when it changes. No context is the same as an empty one.
 *
 * @category models
 * @since 0.3.0
 */
export const hashContext = (context = ""): string => hashText(context);

/**
 * One entry of a translation file: the source alone, or with its state and
 * the hash of the text it translates.
 *
 * @category files
 * @since 0.1.0
 */
export const FileEntry = Schema.Union([
  Schema.String,
  Schema.Struct({
    source: Schema.String.annotate({ description: "The translation, in MessageFormat 2." }),
    state: Schema.optionalKey(
      State.annotate({ description: "Where it is in its workflow. Without one, translated." }),
    ),
    sourceHash: Schema.optionalKey(
      Schema.String.annotate({ description: "The hash of the text it was translated from." }),
    ),
    contextHash: Schema.optionalKey(
      Schema.String.annotate({ description: "The hash of the message's context at the time." }),
    ),
    origin: Schema.optionalKey(
      Origin.annotate({ description: "The machine that drafted it, and who reviewed it." }),
    ),
  }),
]).annotate({ description: "A translation: its MessageFormat 2 text, alone or with its state." });

/**
 * @category files
 * @since 0.1.0
 */
export type FileEntry = typeof FileEntry.Type;

/**
 * The JSON translation file: a locale and its messages by ID. The package
 * publishes its JSON Schema as `schema/translations.json`, which a file can
 * name in `$schema` for editors to check it.
 *
 * @category files
 * @since 0.1.0
 */
export const File = Schema.Struct({
  $schema: Schema.optionalKey(
    Schema.String.annotate({ description: "Where to find this schema, for editors." }),
  ),
  locale: Schema.String.annotate({ description: "The locale's BCP 47 tag, such as de-AT." }),
  messages: Schema.Record(Schema.String, FileEntry).annotate({
    description: "Each message's translation, by the message's ID.",
  }),
});

/**
 * @category files
 * @since 0.1.0
 */
export type File = typeof File.Type;

type Translatable<C> = {
  readonly [
    K in keyof Catalog.Messages<C> as IsDoNotTranslate<Catalog.Messages<C>[K]> extends true
      ? never
      : K
  ]: Catalog.Messages<C>[K];
};

/** The names of what `P` holds, none for an empty or unknown record. */
type Names<P> = string extends keyof P ? never : keyof P;

/**
 * The source's parameters as builder variables, for a translation written
 * as a function of them.
 *
 * @category type-level
 * @since 0.1.0
 */
export type Variables<M> = {
  readonly [K in keyof Params<M> & string]: Mf.Variable<K, Params<M>[K]>;
};

/**
 * One translation of the message `M`: MF2 text, an `Mf` fragment, or a
 * function from the source's parameters, as `Mf` variables, to a fragment.
 *
 * @category type-level
 * @since 0.1.0
 */
export type Value<M> =
  | string
  | Mf.Piece<unknown>
  | ((variables: Variables<M>) => Mf.Piece<unknown>);

/** A type no value has, which names what is wrong. */
type Problem<Message extends string> = { readonly [K in Message]: never };

/** The variables a translation reads. */
type Reads<V> = V extends string
  ? VariablesOf<V>
  : V extends Mf.Piece<infer P>
    ? Names<P>
    : V extends (variables: never) => Mf.Piece<infer P>
      ? Names<P>
      : never;

type Unknown<C, K extends keyof Translatable<C>, V> = Exclude<
  Reads<V>,
  Names<Params<Translatable<C>[K]>>
>;

/**
 * What each translation in `T` must be: a key of the catalog `C` that
 * needs translating, which reads only its source's variables. Anything else
 * is a type error that names the problem.
 *
 * @category type-level
 * @since 0.1.0
 */
export type Checked<C, T> = {
  readonly [K in keyof T]: K extends keyof Translatable<C>
    ? [Unknown<C, K, T[K]>] extends [never]
      ? unknown
      : Problem<`$${Unknown<C, K, T[K]> & string} isn't a variable of ${K & string}`>
    : Problem<`${K & string} isn't a message of the catalog that needs translating`>;
};

/**
 * A complete locale's translations: one for every message of the catalog
 * `C` that needs translating.
 *
 * @category type-level
 * @since 0.1.0
 */
export type Complete<C> = { readonly [K in keyof Translatable<C>]: Value<Translatable<C>[K]> };

/**
 * Nothing when `T` translates every message of the catalog `C` that needs
 * translating; otherwise a type that names each one missing.
 *
 * @category type-level
 * @since 0.1.0
 */
export type Missing<C, T> = [Exclude<keyof Translatable<C>, keyof T>] extends [never]
  ? unknown
  : Problem<`${Exclude<keyof Translatable<C>, keyof T> & string} has no translation`>;

/**
 * A partial locale's translations: any messages of the catalog `C` that
 * need translating.
 *
 * @category type-level
 * @since 0.1.0
 */
export type Some<C> = { readonly [K in keyof Translatable<C>]?: Value<Translatable<C>[K]> };

type Letter =
  | "a"
  | "b"
  | "c"
  | "d"
  | "e"
  | "f"
  | "g"
  | "h"
  | "i"
  | "j"
  | "k"
  | "l"
  | "m"
  | "n"
  | "o"
  | "p"
  | "q"
  | "r"
  | "s"
  | "t"
  | "u"
  | "v"
  | "w"
  | "x"
  | "y"
  | "z";
type Digit = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9";

/** How long `S` is, or `never` when it has a character outside `Allowed`. */
type Length<
  S extends string,
  Allowed,
  Seen extends ReadonlyArray<unknown> = [],
> = S extends `${infer Head}${infer Rest}`
  ? Lowercase<Head> extends Allowed
    ? Length<Rest, Allowed, [...Seen, Head]>
    : never
  : Seen["length"];

/** Whether each subtag of `S` is one to eight letters or digits. */
type Subtags<S extends string> = S extends `${infer Head}-${infer Rest}`
  ? Subtags<Head> extends true
    ? Subtags<Rest>
    : false
  : [Length<S, Letter | Digit>] extends [1 | 2 | 3 | 4 | 5 | 6 | 7 | 8]
    ? [Length<S, Letter | Digit>] extends [never]
      ? false
      : true
    : false;

type Language<S extends string> = S extends `${infer Head}-${string}` ? Head : S;

/**
 * Nothing when the literal `L` has the shape of a BCP 47 tag, or isn't a
 * literal; otherwise a type that says it hasn't. Whether the project has
 * the locale is the loader's to report, as `unknown-locale`.
 *
 * @category type-level
 * @since 0.3.0
 */
export type WellFormed<L extends string> = string extends L
  ? unknown
  : [L] extends [Locale]
    ? unknown
    : [Length<Language<L>, Letter>] extends [never]
      ? Problem<`${L} isn't a BCP 47 language tag`>
      : [Length<Language<L>, Letter>, Subtags<L>] extends [2 | 3 | 5 | 6 | 7 | 8, true]
        ? unknown
        : Problem<`${L} isn't a BCP 47 language tag`>;

/** Each parameter of a source message as a bare variable. */
const variablesOf = (source: string): Record.ReadonlyRecord<string, Mf.AnyVariable> =>
  Result.match(parseResult(source), {
    onFailure: () => ({}),
    onSuccess: (model) =>
      Record.fromEntries(Array.map(params(model), ({ name }) => [name, Mf.param(name)] as const)),
  });

/**
 * A translation written as a function, called with every variable its
 * source has. A method's parameter is bivariant, so each message's own
 * {@link Value} is one.
 */
type Translator = {
  bivariant(variables: Record.ReadonlyRecord<string, Mf.AnyVariable>): Mf.Piece<unknown>;
}["bivariant"];

type AnyValue = string | Mf.Piece<unknown> | Translator;

const fileOf = (
  catalog: Record.ReadonlyRecord<string, unknown>,
  locale: string,
  messages: Record.ReadonlyRecord<string, AnyValue>,
): File => {
  const sources = Record.fromEntries(
    Array.map(Catalog.entries(catalog), (entry) => [entry.id, entry.message.source] as const),
  );
  const sourceOf = (id: string, value: AnyValue): string =>
    Predicate.isString(value)
      ? value
      : Mf.toSource(
          Predicate.isFunction(value)
            ? value(variablesOf(Option.getOrElse(Record.get(sources, id), () => "")))
            : value,
        );
  return {
    locale,
    messages: Record.map(messages, (value, id) => ({
      source: sourceOf(id, value),
      state: "final" as const,
    })),
  };
};

/**
 * A locale's translations of a catalog, written in TypeScript: every message
 * of `catalog` that isn't `doNotTranslate` must be there, by ID, and each
 * may read only its source's variables. Export it from a module in the
 * translations directory; each translation counts as `final`.
 *
 * `catalog` is a `Catalog.make` tree or a catalog module's namespace
 * (`import * as catalog`). A translation is MF2 text, an `Mf` fragment, or a
 * function that takes the source's parameters as `Mf` variables. For a
 * regional variant or a layer, use {@link partial}.
 *
 * @example
 * export default Translation.make(catalog, "de", {
 *   greeting: "Hallo, {$name}!",
 *   "checkout.total": ({ amount }) => Mf.t`Summe: ${Mf.currency(amount, { currency: "EUR" })}`,
 * })
 *
 * @category constructors
 * @since 0.1.0
 */
export const make = <
  const C extends Record.ReadonlyRecord<string, unknown>,
  const T extends Some<C>,
  const L extends string = string,
>(
  catalog: C,
  locale: L & WellFormed<L>,
  messages: T & Checked<C, T> & Missing<C, T>,
): File => fileOf(catalog, locale, messages);

/**
 * A partial locale's translations of a catalog, for a regional variant or a
 * layer that holds only what differs from its chain: as {@link make}, but
 * every message is optional.
 *
 * @category constructors
 * @since 0.1.0
 */
export const partial = <
  const C extends Record.ReadonlyRecord<string, unknown>,
  const T extends Some<C>,
  const L extends string = string,
>(
  catalog: C,
  locale: L & WellFormed<L>,
  messages: T & Checked<C, T>,
): File => fileOf(catalog, locale, messages);

/** A source message as validation sees it. */
export interface Source {
  readonly id: string;
  readonly source: string;
  readonly message: DataModel.Message;
  readonly doNotTranslate: boolean;
  /** The most characters a translation may take, from `Message.make`. */
  readonly maxLength?: number;
  /** What translators are told about where it is used, from `Message.make`. */
  readonly context?: string;
  /** Whether each translation needs a person's review; none does by default. */
  readonly requiresReview?: boolean;
}

/**
 * Translations by locale, then message ID, for constant-time lookups.
 * Where a locale has two translations of a message, the first wins.
 *
 * @category models
 * @since 0.1.0
 */
export type Index = Record.ReadonlyRecord<string, Record.ReadonlyRecord<string, Translation>>;

/**
 * Indexes translations by locale and message ID.
 *
 * @category constructors
 * @since 0.1.0
 */
export const index = (translations: ReadonlyArray<Translation>): Index =>
  Record.map(
    Array.groupBy(translations, (translation) => translation.locale),
    (group) =>
      Record.fromEntries(
        Array.map(Array.reverse(group), (translation) => [translation.messageId, translation]),
      ),
  );

/**
 * A locale's translation of a message.
 *
 * @category resolution
 * @since 0.1.0
 */
export const lookup = (
  translations: Index,
  locale: string,
  messageId: string,
): Option.Option<Translation> =>
  Option.flatMap(Record.get(translations, locale), (messages) => Record.get(messages, messageId));

const variables = (message: DataModel.Message): ReadonlyArray<string> =>
  Array.map(params(message), (param) => param.name);

// A source is checked against each locale's translation of it, so what
// validation needs from it is worked out once, when it is first needed.
const once = <A>(transform: (source: Source) => A): ((source: Source) => A) => {
  const cache = new WeakMap<Source, { readonly value: A }>();
  return (source) => {
    const cached = cache.get(source);
    if (cached !== undefined) return cached.value;
    const value = transform(source);
    cache.set(source, { value });
    return value;
  };
};

const patternsOf = (message: DataModel.Message): ReadonlyArray<DataModel.Pattern> =>
  message.type === "select"
    ? Array.map(message.variants, (variant) => variant.value)
    : [message.pattern];

/** The names of a message's markup, in any variant. */
const markupNames = (message: DataModel.Message): ReadonlyArray<string> =>
  Array.dedupe(
    Array.flatMap(patternsOf(message), (pattern) =>
      Array.filterMap(pattern, (part) =>
        !Predicate.isString(part) && part.type === "markup"
          ? Result.succeed(part.name)
          : Result.failVoid,
      ),
    ),
  );

const sourceMarkup = /* @__PURE__ */ once((source) => markupNames(source.message));
const sourceVariables = /* @__PURE__ */ once((source) => variables(source.message));
const hashOf = /* @__PURE__ */ once((source) => hashModel(source.message));
const contextHashOf = /* @__PURE__ */ once((source) => hashContext(source.context));

/** The hash of the text a translation of `source` is made from. */
const basisHash = (source: Source, basis: string): string =>
  basis === source.source ? hashOf(source) : hashSource(basis);

const missingCategories = (
  message: DataModel.SelectMessage,
  position: number,
  locale: string,
  type: Intl.PluralRuleType,
): ReadonlyArray<string> => {
  const keys = Array.filterMap(message.variants, (variant) => {
    const key = variant.keys[position];
    return key?.type === "literal" ? Result.succeed(key.value) : Result.failVoid;
  });
  return Array.filter(
    PluralRules.categories(locale, type),
    (category) => category !== "other" && !Array.contains(keys, category),
  );
};

const pluralDiagnostics = (translation: Translation): ReadonlyArray<MissingPluralCategory> => {
  const message = translation.message;
  if (message.type !== "select") return [];
  return Array.filterMap(selectors(message), ([name, fn], position) =>
    Option.flatMap(fn, pluralType).pipe(
      Option.map((type) => missingCategories(message, position, translation.locale, type)),
      Option.filter(Array.isReadonlyArrayNonEmpty),
      Option.match({
        onNone: () => Result.failVoid,
        onSome: (categories) =>
          Result.succeed(new MissingPluralCategory({ variable: name, categories })),
      }),
    ),
  );
};

const selectorDiagnostics = (
  source: Source,
  translation: Translation,
): ReadonlyArray<SelectorMismatch> => {
  const expected = Record.fromEntries(selectors(source.message));
  return Array.filterMap(selectors(translation.message), ([name, fn]) => {
    const want = Option.flatten(Record.get(expected, name));
    const [firstOption, secondOption] = [
      Option.map(want, (functionRef) => functionRef.name),
      Option.map(fn, (functionRef) => functionRef.name),
    ];
    return Option.isSome(firstOption) &&
      Option.getOrElse(secondOption, () => "") !== firstOption.value
      ? Result.succeed(
          new SelectorMismatch({
            variable: name,
            expected: firstOption.value,
            actual: Option.getOrElse(secondOption, () => "(none)"),
          }),
        )
      : Result.failVoid;
  });
};

const markupDiagnostic = (
  source: Source,
  translation: Translation,
): Option.Option<MarkupMismatch> => {
  const expected = sourceMarkup(source);
  const actual = markupNames(translation.message);
  const missing = Array.difference(expected, actual);
  const unknown = Array.difference(actual, expected);
  return Array.isReadonlyArrayEmpty(missing) && Array.isReadonlyArrayEmpty(unknown)
    ? Option.none()
    : Option.some(new MarkupMismatch({ missing, unknown }));
};

const segmenter = /* @__PURE__ */ new Intl.Segmenter(undefined, { granularity: "grapheme" });

// Grapheme clusters, so a letter with combining marks or an emoji sequence
// counts once; printable ASCII is one cluster per character.
const graphemes = (text: string): number => {
  if (/^[\x20-\x7e]*$/.test(text)) return text.length;
  return Array.fromIterable(segmenter.segment(text)).length;
};

const patternLength = (pattern: DataModel.Pattern): number =>
  Array.reduce(pattern, 0, (total, part) =>
    Predicate.isString(part)
      ? total + graphemes(part)
      : part.type === "markup" || part.span === undefined
        ? total
        : total + part.span.end - part.span.start,
  );

/** The length of a message's longest variant. */
const messageLength = (message: DataModel.Message): number =>
  message.type === "select"
    ? Array.reduce(message.variants, 0, (longest, variant) =>
        Math.max(longest, patternLength(variant.value)),
      )
    : patternLength(message.pattern);

const lengthDiagnostic = (source: Source, translation: Translation): Option.Option<TooLong> =>
  Option.flatMap(Option.fromUndefinedOr(source.maxLength), (maxLength) => {
    const length = messageLength(translation.message);
    return length > maxLength ? Option.some(new TooLong({ length, maxLength })) : Option.none();
  });

/** What changed since a translation was made, if anything it recorded did. */
const staleness = (
  source: Source,
  translation: Translation,
  basis: string,
): Option.Option<StaleTranslation> => {
  const { sourceHash, contextHash } = translation;
  const changed = Array.getSomes([
    sourceHash === undefined || isHashOf(sourceHash, basis, basisHash(source, basis))
      ? Option.none()
      : Option.some("text" as const),
    contextHash === undefined || contextHash === contextHashOf(source)
      ? Option.none()
      : Option.some("context" as const),
  ]);
  return Array.isReadonlyArrayEmpty(changed)
    ? Option.none()
    : Option.some(new StaleTranslation({ changed }));
};

/**
 * Whether nobody has vouched for a translation: it is `new` or `stale`, or
 * its file records no state for it.
 *
 * @category workflow
 * @since 0.3.0
 */
export const isUnreviewed = (translation: Translation): boolean =>
  translation.state === "new" ||
  translation.state === "stale" ||
  (translation.assumedState ?? false);

/**
 * Every finding about one translation of a source message: variables it
 * reads that the source doesn't, or never reads; selectors read through
 * another function; markup it leaves out or adds; a review it needs and hasn't had; the target locale's
 * plural categories it has no variant for; text longer than the source's
 * `maxLength`; and a `basis` or context that changed since it was translated.
 * The basis is the text it was made from: the source message unless given.
 *
 * @category validation
 * @since 0.1.0
 */
export const validate = (
  source: Source,
  translation: Translation,
  overrides: Overrides = {},
  basis: string = source.source,
): ReadonlyArray<Diagnostic> => {
  const location = { messageId: translation.messageId, locale: translation.locale };
  const expected = sourceVariables(source);
  const actual = variables(translation.message);
  const errors = [
    ...Array.map(
      Array.filter(actual, (name) => !Array.contains(expected, name)),
      (variable) => report(overrides, "error", new UnknownVariable({ variable }), location),
    ),
    ...Array.map(selectorDiagnostics(source, translation), (reason) =>
      report(overrides, "error", reason, location),
    ),
    (source.requiresReview ?? false) && isUnreviewed(translation)
      ? report(overrides, "error", new UnreviewedTranslation({}), location)
      : Option.none(),
  ];
  const warnings = [
    ...Array.map(
      Array.filter(expected, (name) => !Array.contains(actual, name)),
      (variable) => report(overrides, "warning", new MissingVariable({ variable }), location),
    ),
    ...Array.map(pluralDiagnostics(translation), (reason) =>
      report(overrides, "warning", reason, location),
    ),
    Option.flatMap(markupDiagnostic(source, translation), (reason) =>
      report(overrides, "warning", reason, location),
    ),
    Option.flatMap(lengthDiagnostic(source, translation), (reason) =>
      report(overrides, "warning", reason, location),
    ),
    Option.flatMap(staleness(source, translation, basis), (reason) =>
      report(overrides, "warning", reason, location),
    ),
  ];
  return Array.getSomes([...errors, ...warnings]);
};

/**
 * The locales {@link validateAll} checks.
 *
 * @category validation
 * @since 0.1.0
 */
export interface Locales {
  readonly sourceLocale: string;
  /** Each locale to check, with its fallback chain: itself first, the source last. */
  readonly chains: Record.ReadonlyRecord<string, ReadonlyArray<string>>;
  /**
   * The locales that hold only what differs from their chain, such as a
   * regional variant or a translation layer. They are never missing a
   * translation, and each of theirs is made from the text its chain would
   * otherwise give rather than from the source message.
   */
  readonly partial: ReadonlyArray<string>;
}

/** The first translation of `messageId` along `chain`, the source locale excepted. */
const inherited = (
  translations: Index,
  messageId: string,
  chain: ReadonlyArray<string>,
  sourceLocale: string,
): Option.Option<Translation> =>
  Array.findFirst(chain, (locale) =>
    locale === sourceLocale ? Option.none() : lookup(translations, locale, messageId),
  );

/** The text a translation is made from: the source message, or what a partial locale would inherit. */
const basisOf = (
  source: Source,
  translation: Translation,
  indexed: Index,
  locales: Locales,
): string =>
  Array.contains(locales.partial, translation.locale)
    ? Option.match(
        Option.flatMap(Record.get(locales.chains, translation.locale), (chain) =>
          inherited(indexed, source.id, Array.drop(chain, 1), locales.sourceLocale),
        ),
        { onNone: () => source.source, onSome: (parent) => parent.source },
      )
    : source.source;

/**
 * Translations with each current `sourceHash` in the format
 * {@link hashSource} gives, so that saving one updates its file. A hash that
 * no longer matches is left as it is.
 *
 * @category workflow
 * @since 0.3.0
 */
export const updateHashes = (
  sources: ReadonlyArray<Source>,
  translations: ReadonlyArray<Translation>,
  locales: Locales,
): ReadonlyArray<Translation> => {
  const byId = Record.fromEntries(Array.map(sources, (source) => [source.id, source]));
  const indexed = index(translations);
  return Array.map(translations, (translation) => {
    const { sourceHash } = translation;
    if (sourceHash === undefined) return translation;
    return Option.match(Record.get(byId, translation.messageId), {
      onNone: () => translation,
      onSome: (source) => {
        const basis = basisOf(source, translation, indexed, locales);
        const current = basisHash(source, basis);
        return sourceHash !== current && isHashOf(sourceHash, basis, current)
          ? new Translation(Struct.assign(translation, { sourceHash: current }))
          : translation;
      },
    });
  });
};

/** What a locale is written in: its language and likely script. */
const writtenIn = (locale: string): string => {
  const { language, script } = new Intl.Locale(locale).maximize();
  return `${language}-${script}`;
};

const letter = /\p{L}/u;

const hasWords = (message: DataModel.Message): boolean =>
  Array.some(patternsOf(message), (pattern) =>
    Array.some(pattern, (part) => Predicate.isString(part) && letter.test(part)),
  );

/** Whether a translation nobody has vouched for is still the source text. */
const isUntranslated = (source: Source, translation: Translation, sourceLocale: string): boolean =>
  translation.source === source.source &&
  !source.doNotTranslate &&
  isUnreviewed(translation) &&
  hasWords(source.message) &&
  writtenIn(translation.locale) !== writtenIn(sourceLocale);

/**
 * Every finding about a project's translations: each one's {@link validate}
 * findings, translations of removed messages, translations that are still the
 * source text, and messages a locale's whole chain has no translation of, unless the locale is partial or the message
 * is marked do-not-translate. A missing translation is an error unless
 * `overrides` says otherwise.
 *
 * @category validation
 * @since 0.1.0
 */
export const validateAll = (
  sources: ReadonlyArray<Source>,
  translations: ReadonlyArray<Translation>,
  locales: Locales,
  overrides: Overrides = {},
): ReadonlyArray<Diagnostic> => {
  const byId = Record.fromEntries(Array.map(sources, (source) => [source.id, source]));
  const indexed = index(translations);
  // One reason serves every finding: a reason is an error, slow to make.
  const missingTranslation = new MissingTranslation({});
  const untranslated = new Untranslated({});
  const isPartial = (locale: string) => Array.contains(locales.partial, locale);
  const checked = Array.flatMap(translations, (translation) =>
    Option.match(Record.get(byId, translation.messageId), {
      onNone: () =>
        Option.toArray(
          report(overrides, "warning", new ExtraTranslation({}), {
            messageId: translation.messageId,
            locale: translation.locale,
          }),
        ),
      onSome: (source) => [
        ...validate(source, translation, overrides, basisOf(source, translation, indexed, locales)),
        ...(isUntranslated(source, translation, locales.sourceLocale)
          ? Option.toArray(
              report(overrides, "warning", untranslated, {
                messageId: translation.messageId,
                locale: translation.locale,
              }),
            )
          : []),
      ],
    }),
  );
  const checkedLocales = Array.filter(
    Record.toEntries(locales.chains),
    ([locale]) => locale !== locales.sourceLocale && !isPartial(locale),
  );
  const missing = Array.flatMap(checkedLocales, ([locale, chain]) =>
    Array.filterMap(sources, (source) =>
      source.doNotTranslate ||
      Option.isSome(inherited(indexed, source.id, chain, locales.sourceLocale))
        ? Result.failVoid
        : Result.succeed(
            report(overrides, "error", missingTranslation, {
              messageId: source.id,
              locale,
            }),
          ),
    ),
  );
  return [...checked, ...Array.getSomes(missing)];
};

/**
 * The translation to use for a message: the first locale in the chain that
 * has one; none means the source message.
 *
 * @category resolution
 * @since 0.1.0
 */
export const resolve = (
  translations: Index,
  messageId: string,
  chain: ReadonlyArray<string>,
): Option.Option<Translation> =>
  Array.findFirst(chain, (locale) => lookup(translations, locale, messageId));

/**
 * A person's review of a translation. Without `source`, or with the same
 * text, they kept it as written; with new text they revised it, and it fails
 * when that text isn't valid MessageFormat 2. Either way it becomes
 * `reviewed`, and a machine translation's origin records the outcome, who
 * and when. A person's translation has no origin and only changes state.
 *
 * @category workflow
 * @since 0.1.0
 */
export const review = (
  translation: Translation,
  options: { readonly by: string; readonly at: DateTime.Utc; readonly source?: string },
): Result.Result<Translation, MessageFormatError> => {
  const revised = options.source !== undefined && options.source !== translation.source;
  const text = revised && options.source !== undefined ? options.source : translation.source;
  return Result.map(
    revised ? parseResult(text) : Result.succeed(translation.message),
    (message) =>
      new Translation({
        messageId: translation.messageId,
        locale: translation.locale,
        ...optionalKey("sourceHash", Option.fromUndefinedOr(translation.sourceHash)),
        ...optionalKey("contextHash", Option.fromUndefinedOr(translation.contextHash)),
        ...optionalKey("file", Option.fromUndefinedOr(translation.file)),
        source: text,
        message,
        state: "reviewed",
        ...optionalKey(
          "origin",
          Option.map(Option.fromUndefinedOr(translation.origin), (origin): Origin => ({
            ...origin,
            review: { outcome: revised ? "revised" : "reviewed", by: options.by, at: options.at },
          })),
        ),
      }),
  );
};
