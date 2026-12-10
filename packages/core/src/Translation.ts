/**
 * Translations: a non-source locale's version of each message, read from
 * interchange files, and their validation against the source message.
 *
 * @since 0.1.0
 */
import * as Arr from "effect/Array";
import * as Hash from "effect/Hash";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { MessageId } from "./Catalog";
import {
  type Diagnostic,
  ExtraTranslation,
  MissingPluralCategory,
  MissingTranslation,
  MissingVariable,
  report,
  SelectorMismatch,
  type Severity,
  StaleTranslation,
  TooLong,
  UnknownVariable,
} from "./Diagnostic";
import { Locale } from "./Locale";
import * as DataModel from "./messageformat/DataModel";
import { functionOf, selectionKind } from "./messageformat/internal/declarations";
import { params } from "./messageformat/Params";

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
  /**
   * {@link hashSource} of the text it was translated from: the source
   * message, or for a partial locale the text its chain would otherwise
   * give. Absent means it was never recorded, and counts as current.
   */
  sourceHash: Schema.optionalKey(Schema.String),
}) {}

/**
 * A stable hash of a source message, stored with its translations to tell
 * when they go stale.
 *
 * @category models
 * @since 0.1.0
 */
export const hashSource = (source: string): string =>
  (Hash.string(source) >>> 0).toString(16).padStart(8, "0");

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
    source: Schema.String,
    state: Schema.optionalKey(State),
    sourceHash: Schema.optionalKey(Schema.String),
  }),
]);

/**
 * @category files
 * @since 0.1.0
 */
export type FileEntry = typeof FileEntry.Type;

/**
 * The JSON translation file: a locale and its messages by ID.
 *
 * @category files
 * @since 0.1.0
 */
export const File = Schema.Struct({
  locale: Schema.String,
  messages: Schema.Record(Schema.String, FileEntry),
});

/**
 * @category files
 * @since 0.1.0
 */
export type File = typeof File.Type;

/**
 * Translations maintained in TypeScript rather than a file, for a locale
 * developers keep themselves. Each counts as `final`.
 *
 * @category files
 * @since 0.1.0
 */
export const forLocale = (locale: string, messages: R.ReadonlyRecord<string, string>): File => ({
  locale,
  messages: R.map(messages, (source) => ({ source, state: "final" as const })),
});

/** A source message as validation sees it. */
export interface Source {
  readonly id: string;
  readonly source: string;
  readonly message: DataModel.Message;
  readonly doNotTranslate: boolean;
  /** The most characters a translation may take, from `Message.make`. */
  readonly maxLength?: number;
}

/**
 * Translations by locale, then message ID, for constant-time lookups.
 * Where a locale has two translations of a message, the first wins.
 *
 * @category models
 * @since 0.1.0
 */
export type Index = R.ReadonlyRecord<string, R.ReadonlyRecord<string, Translation>>;

/**
 * Indexes translations by locale and message ID.
 *
 * @category constructors
 * @since 0.1.0
 */
export const index = (translations: ReadonlyArray<Translation>): Index =>
  R.map(
    Arr.groupBy(translations, (translation) => translation.locale),
    (group) =>
      R.fromEntries(
        Arr.map(Arr.reverse(group), (translation) => [translation.messageId, translation]),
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
  Option.flatMap(R.get(translations, locale), (messages) => R.get(messages, messageId));

const variables = (message: DataModel.Message): ReadonlyArray<string> =>
  Arr.map(params(message), (param) => param.name);

interface Facts {
  readonly variables: ReadonlyArray<string>;
  readonly hash: string;
}

// A source is checked against each locale's translation of it, so what
// validation needs from it is worked out once.
const sourceFacts = /* @__PURE__ */ new WeakMap<Source, Facts>();

const factsOf = (source: Source): Facts => {
  const cached = sourceFacts.get(source);
  if (cached !== undefined) return cached;
  const facts = { variables: variables(source.message), hash: hashSource(source.source) };
  sourceFacts.set(source, facts);
  return facts;
};

const selectors = (
  message: DataModel.Message,
): ReadonlyArray<readonly [name: string, fn: Option.Option<DataModel.FunctionRef>]> =>
  message.type === "select"
    ? Arr.map(message.selectors, (selector) => [selector.name, functionOf(message, selector.name)])
    : [];

/** The plural rule type a selector's function selects with, if any. */
const pluralType = (fn: DataModel.FunctionRef): Option.Option<Intl.PluralRuleType> => {
  const kind = selectionKind(fn);
  return kind === "plural"
    ? Option.some("cardinal")
    : kind === "ordinal"
      ? Option.some("ordinal")
      : Option.none();
};

// Intl objects are slow to make, and validation asks the same few questions
// of them for every translation.
const pluralCategories = /* @__PURE__ */ MutableHashMap.empty<string, ReadonlyArray<string>>();

const categoriesOf = (locale: string, type: Intl.PluralRuleType): ReadonlyArray<string> => {
  const key = `${type} ${locale}`;
  return Option.getOrElse(MutableHashMap.get(pluralCategories, key), () => {
    const categories = new Intl.PluralRules(locale, { type }).resolvedOptions().pluralCategories;
    MutableHashMap.set(pluralCategories, key, categories);
    return categories;
  });
};

const missingCategories = (
  message: DataModel.SelectMessage,
  position: number,
  locale: string,
  type: Intl.PluralRuleType,
): ReadonlyArray<string> => {
  const keys = Arr.filterMap(message.variants, (variant) => {
    const key = variant.keys[position];
    return key?.type === "literal" ? Result.succeed(key.value) : Result.failVoid;
  });
  return Arr.filter(
    categoriesOf(locale, type),
    (category) => category !== "other" && !Arr.contains(keys, category),
  );
};

const pluralDiagnostics = (translation: Translation): ReadonlyArray<MissingPluralCategory> => {
  const message = translation.message;
  if (message.type !== "select") return [];
  return Arr.filterMap(selectors(message), ([name, fn], position) =>
    Option.flatMap(fn, pluralType).pipe(
      Option.map((type) => missingCategories(message, position, translation.locale, type)),
      Option.filter(Arr.isReadonlyArrayNonEmpty),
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
  const expected = R.fromEntries(selectors(source.message));
  return Arr.filterMap(selectors(translation.message), ([name, fn]) => {
    const want = Option.flatten(R.get(expected, name));
    const [a, b] = [Option.map(want, (f) => f.name), Option.map(fn, (f) => f.name)];
    return Option.isSome(a) && Option.getOrElse(b, () => "") !== a.value
      ? Result.succeed(
          new SelectorMismatch({
            variable: name,
            expected: a.value,
            actual: Option.getOrElse(b, () => "(none)"),
          }),
        )
      : Result.failVoid;
  });
};

const segmenter = /* @__PURE__ */ new Intl.Segmenter(undefined, { granularity: "grapheme" });

// Grapheme clusters, so a letter with combining marks or an emoji sequence
// counts once; printable ASCII is one cluster per character.
const graphemes = (text: string): number => {
  if (/^[\x20-\x7e]*$/.test(text)) return text.length;
  return Arr.fromIterable(segmenter.segment(text)).length;
};

const patternLength = (pattern: DataModel.Pattern): number =>
  Arr.reduce(pattern, 0, (total, part) =>
    P.isString(part)
      ? total + graphemes(part)
      : part.type === "markup" || part.span === undefined
        ? total
        : total + part.span.end - part.span.start,
  );

/** The length of a message's longest variant. */
const messageLength = (message: DataModel.Message): number =>
  message.type === "select"
    ? Arr.reduce(message.variants, 0, (longest, variant) =>
        Math.max(longest, patternLength(variant.value)),
      )
    : patternLength(message.pattern);

const lengthDiagnostic = (source: Source, translation: Translation): Option.Option<TooLong> =>
  Option.flatMap(Option.fromUndefinedOr(source.maxLength), (maxLength) => {
    const length = messageLength(translation.message);
    return length > maxLength ? Option.some(new TooLong({ length, maxLength })) : Option.none();
  });

/**
 * Every finding about one translation of a source message: variables it
 * reads that the source doesn't, or never reads; selectors read through
 * another function; the target locale's plural categories it has no
 * variant for; text longer than the source's `maxLength`; and a `basis`
 * that changed since it was translated. The basis is the text it was made
 * from: the source message unless given.
 *
 * @category validation
 * @since 0.1.0
 */
export const validate = (
  source: Source,
  translation: Translation,
  overrides: R.ReadonlyRecord<string, Severity> = {},
  basis: string = source.source,
): ReadonlyArray<Diagnostic> => {
  const location = { messageId: translation.messageId, locale: translation.locale };
  const facts = factsOf(source);
  const expected = facts.variables;
  const actual = variables(translation.message);
  const errors = [
    ...Arr.map(
      Arr.filter(actual, (name) => !Arr.contains(expected, name)),
      (variable) => report(overrides, "error", new UnknownVariable({ variable }), location),
    ),
    ...Arr.map(selectorDiagnostics(source, translation), (reason) =>
      report(overrides, "error", reason, location),
    ),
  ];
  const warnings = [
    ...Arr.map(
      Arr.filter(expected, (name) => !Arr.contains(actual, name)),
      (variable) => report(overrides, "warning", new MissingVariable({ variable }), location),
    ),
    ...Arr.map(pluralDiagnostics(translation), (reason) =>
      report(overrides, "warning", reason, location),
    ),
    Option.flatMap(lengthDiagnostic(source, translation), (reason) =>
      report(overrides, "warning", reason, location),
    ),
    translation.sourceHash === undefined ||
    translation.sourceHash === (basis === source.source ? facts.hash : hashSource(basis))
      ? Option.none()
      : report(overrides, "warning", new StaleTranslation({}), location),
  ];
  return Arr.getSomes([...errors, ...warnings]);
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
  readonly chains: R.ReadonlyRecord<string, ReadonlyArray<string>>;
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
  Arr.findFirst(chain, (locale) =>
    locale === sourceLocale ? Option.none() : lookup(translations, locale, messageId),
  );

/**
 * Every finding about a project's translations: each one's {@link validate}
 * findings, translations of removed messages, and messages a locale's whole
 * chain has no translation of, unless the locale is partial or the message
 * is marked do-not-translate.
 *
 * @category validation
 * @since 0.1.0
 */
export const validateAll = (
  sources: ReadonlyArray<Source>,
  translations: ReadonlyArray<Translation>,
  locales: Locales,
  overrides: R.ReadonlyRecord<string, Severity> = {},
): ReadonlyArray<Diagnostic> => {
  const byId = R.fromEntries(Arr.map(sources, (source) => [source.id, source]));
  const indexed = index(translations);
  // One reason serves every finding: a reason is an error, slow to make.
  const missingTranslation = new MissingTranslation({});
  const isPartial = (locale: string) => Arr.contains(locales.partial, locale);
  const basisOf = (source: Source, translation: Translation): string =>
    isPartial(translation.locale)
      ? Option.match(
          Option.flatMap(R.get(locales.chains, translation.locale), (chain) =>
            inherited(indexed, source.id, Arr.drop(chain, 1), locales.sourceLocale),
          ),
          { onNone: () => source.source, onSome: (parent) => parent.source },
        )
      : source.source;
  const checked = Arr.flatMap(translations, (translation) =>
    Option.match(R.get(byId, translation.messageId), {
      onNone: () =>
        Option.toArray(
          report(overrides, "warning", new ExtraTranslation({}), {
            messageId: translation.messageId,
            locale: translation.locale,
          }),
        ),
      onSome: (source) => validate(source, translation, overrides, basisOf(source, translation)),
    }),
  );
  const checkedLocales = Arr.filter(
    R.toEntries(locales.chains),
    ([locale]) => locale !== locales.sourceLocale && !isPartial(locale),
  );
  const missing = Arr.flatMap(checkedLocales, ([locale, chain]) =>
    Arr.filterMap(sources, (source) =>
      source.doNotTranslate ||
      Option.isSome(inherited(indexed, source.id, chain, locales.sourceLocale))
        ? Result.failVoid
        : Result.succeed(
            report(overrides, "warning", missingTranslation, {
              messageId: source.id,
              locale,
            }),
          ),
    ),
  );
  return [...checked, ...Arr.getSomes(missing)];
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
  Arr.findFirst(chain, (locale) => lookup(translations, locale, messageId));
