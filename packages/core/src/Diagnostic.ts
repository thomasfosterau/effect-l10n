/**
 * Findings about a project: invalid or colliding message IDs, translations
 * that don't match their source, what a target can't compile, and the
 * MessageFormat 2 engine's own diagnostics, each with where it was found.
 * Findings accumulate; none stops the load.
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Context from "effect/Context";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as MessageFormatError from "./messageformat/MessageFormatError";

const ids = Schema.Array(Schema.String);

/**
 * `invalid-message-id`: an ID isn't a dotted path of identifiers every
 * target accepts.
 *
 * @category reasons
 * @since 0.1.0
 */
export class InvalidMessageId extends Schema.TaggedError<
  InvalidMessageId,
  { readonly brand: unique symbol }
>()("InvalidMessageId", { id: Schema.String }) {
  /** effect-l10n's name for this finding. */
  readonly code = "invalid-message-id";
  override get message(): string {
    return `${this.id} isn't a valid message ID`;
  }
}

/**
 * `duplicate-message-id`: two messages have the same ID.
 *
 * @category reasons
 * @since 0.1.0
 */
export class DuplicateMessageId extends Schema.TaggedError<
  DuplicateMessageId,
  { readonly brand: unique symbol }
>()("DuplicateMessageId", { id: Schema.String, files: ids }) {
  /** effect-l10n's name for this finding. */
  readonly code = "duplicate-message-id";
  override get message(): string {
    return `${this.id} is defined more than once`;
  }
}

/**
 * `message-id-collision`: distinct IDs map to the same identifier on a
 * target, such as `fooBar` and `foo_bar` on Android.
 *
 * @category reasons
 * @since 0.1.0
 */
export class MessageIdCollision extends Schema.TaggedError<
  MessageIdCollision,
  { readonly brand: unique symbol }
>()("MessageIdCollision", { platform: Schema.String, identifier: Schema.String, ids }) {
  /** effect-l10n's name for this finding. */
  readonly code = "message-id-collision";
  override get message(): string {
    return `${Array.join(this.ids, ", ")} all become ${this.identifier} on ${this.platform}`;
  }
}

/**
 * `unknown-variable`: a translation reads a variable its source doesn't.
 *
 * @category reasons
 * @since 0.1.0
 */
export class UnknownVariable extends Schema.TaggedError<
  UnknownVariable,
  { readonly brand: unique symbol }
>()("UnknownVariable", { variable: Schema.String }) {
  /** effect-l10n's name for this finding. */
  readonly code = "unknown-variable";
  override get message(): string {
    return `$${this.variable} isn't a parameter of the source message`;
  }
}

/**
 * `missing-variable`: a translation never reads one of its source's
 * parameters.
 *
 * @category reasons
 * @since 0.1.0
 */
export class MissingVariable extends Schema.TaggedError<
  MissingVariable,
  { readonly brand: unique symbol }
>()("MissingVariable", { variable: Schema.String }) {
  /** effect-l10n's name for this finding. */
  readonly code = "missing-variable";
  override get message(): string {
    return `$${this.variable} from the source message is never used`;
  }
}

/**
 * `selector-mismatch`: a translation selects on a variable through a
 * different function than its source does.
 *
 * @category reasons
 * @since 0.1.0
 */
export class SelectorMismatch extends Schema.TaggedError<
  SelectorMismatch,
  { readonly brand: unique symbol }
>()("SelectorMismatch", {
  variable: Schema.String,
  expected: Schema.String,
  actual: Schema.String,
}) {
  /** effect-l10n's name for this finding. */
  readonly code = "selector-mismatch";
  override get message(): string {
    return `$${this.variable} is selected with :${this.actual}, not :${this.expected}`;
  }
}

/**
 * `missing-plural-category`: a plural selector has no variant for some of
 * the target locale's CLDR plural categories, which fall to `*`.
 *
 * @category reasons
 * @since 0.1.0
 */
export class MissingPluralCategory extends Schema.TaggedError<
  MissingPluralCategory,
  { readonly brand: unique symbol }
>()("MissingPluralCategory", { variable: Schema.String, categories: ids }) {
  /** effect-l10n's name for this finding. */
  readonly code = "missing-plural-category";
  override get message(): string {
    return `$${this.variable} has no variant for ${Array.join(this.categories, ", ")}`;
  }
}

/**
 * `typescript-translations-disabled`: a TypeScript translation module was
 * skipped because `translations.modules` is false.
 *
 * @category reasons
 * @since 0.1.0
 */
export class TypeScriptTranslationsDisabled extends Schema.TaggedError<
  TypeScriptTranslationsDisabled,
  { readonly brand: unique symbol }
>()("TypeScriptTranslationsDisabled", {}) {
  /** effect-l10n's name for this finding. */
  readonly code = "typescript-translations-disabled";
  override get message(): string {
    return "TypeScript translations are disabled; set translations.modules to true to load this module";
  }
}

/**
 * `missing-translation`: a locale has no translation of a message, so it
 * falls back along its chain.
 *
 * @category reasons
 * @since 0.1.0
 */
export class MissingTranslation extends Schema.TaggedError<
  MissingTranslation,
  { readonly brand: unique symbol }
>()("MissingTranslation", {}) {
  /** effect-l10n's name for this finding. */
  readonly code = "missing-translation";
  override get message(): string {
    return "No translation";
  }
}

/**
 * `extra-translation`: a translation's message is no longer in the source.
 *
 * @category reasons
 * @since 0.1.0
 */
export class ExtraTranslation extends Schema.TaggedError<
  ExtraTranslation,
  { readonly brand: unique symbol }
>()("ExtraTranslation", {}) {
  /** effect-l10n's name for this finding. */
  readonly code = "extra-translation";
  override get message(): string {
    return "The source message was removed";
  }
}

/**
 * `unknown-locale`: a file holds translations for a locale the config lists
 * in neither `locales` nor `layers`, so nothing uses them.
 *
 * @category reasons
 * @since 0.2.0
 */
export class UnknownLocale extends Schema.TaggedError<
  UnknownLocale,
  { readonly brand: unique symbol }
>()("UnknownLocale", { configured: ids }) {
  /** effect-l10n's name for this finding. */
  readonly code = "unknown-locale";
  override get message(): string {
    return `The config doesn't list this locale; it lists ${Array.join(this.configured, ", ")}`;
  }
}

/**
 * `duplicate-translation`: a message has two translations in one locale.
 * The first, by file name, is used.
 *
 * @category reasons
 * @since 0.2.0
 */
export class DuplicateTranslation extends Schema.TaggedError<
  DuplicateTranslation,
  { readonly brand: unique symbol }
>()("DuplicateTranslation", { used: Schema.String }) {
  /** effect-l10n's name for this finding. */
  readonly code = "duplicate-translation";
  override get message(): string {
    return `Already translated in ${this.used}, which is used instead`;
  }
}

const stale = Schema.Array(Schema.Literals(["text", "context"]));

/**
 * `stale-translation`: the source message's `text`, its `context`, or both
 * `changed` after it was translated.
 *
 * @category reasons
 * @since 0.1.0
 */
export class StaleTranslation extends Schema.TaggedError<
  StaleTranslation,
  { readonly brand: unique symbol }
>()("StaleTranslation", {
  changed: stale.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(["text" as const])),
    Schema.withConstructorDefault(Effect.succeed(["text" as const])),
  ),
}) {
  /** effect-l10n's name for this finding. */
  readonly code = "stale-translation";
  override get message(): string {
    const [text, context] = [
      Array.contains(this.changed, "text"),
      Array.contains(this.changed, "context"),
    ];
    return `${
      text && context
        ? "The source message and its context"
        : context
          ? "The source message's context"
          : "The source message"
    } changed since this was translated`;
  }
}

/**
 * `unreviewed-translation`: nobody has reviewed a translation whose message
 * requires it, through its own `requiresReview` or the config's.
 *
 * @category reasons
 * @since 0.3.0
 */
export class UnreviewedTranslation extends Schema.TaggedError<
  UnreviewedTranslation,
  { readonly brand: unique symbol }
>()("UnreviewedTranslation", {}) {
  /** effect-l10n's name for this finding. */
  readonly code = "unreviewed-translation";
  override get message(): string {
    return "This translation needs a review before it ships, and nobody has recorded one";
  }
}

const tags = (names: ReadonlyArray<string>) =>
  Array.join(
    Array.map(names, (name) => `{#${name}}`),
    ", ",
  );

/**
 * `markup-mismatch`: a translation leaves out markup its message has
 * (`missing`), or has markup its message doesn't (`unknown`).
 *
 * @category reasons
 * @since 0.3.0
 */
export class MarkupMismatch extends Schema.TaggedError<
  MarkupMismatch,
  { readonly brand: unique symbol }
>()("MarkupMismatch", {
  missing: Schema.Array(Schema.String),
  unknown: Schema.Array(Schema.String),
}) {
  /** effect-l10n's name for this finding. */
  readonly code = "markup-mismatch";
  override get message(): string {
    return Array.join(
      [
        ...(Array.isReadonlyArrayEmpty(this.missing) ? [] : [`leaves out ${tags(this.missing)}`]),
        ...(Array.isReadonlyArrayEmpty(this.unknown)
          ? []
          : [`has ${tags(this.unknown)}, which the source doesn't`]),
      ],
      " and ",
    );
  }
}

/**
 * `untranslated`: a translation into another language is the source text word
 * for word, and nobody has vouched for it.
 *
 * @category reasons
 * @since 0.3.0
 */
export class Untranslated extends Schema.TaggedError<
  Untranslated,
  { readonly brand: unique symbol }
>()("Untranslated", {}) {
  /** effect-l10n's name for this finding. */
  readonly code = "untranslated";
  override get message(): string {
    return "This is the source text; translate it, or record a review if it should stay the same";
  }
}

/**
 * `too-long`: a translation, in its longest variant, is longer than its
 * message's `maxLength`. Text counts by grapheme cluster and each
 * placeholder by the length of its source, such as `{$name}`.
 *
 * @category reasons
 * @since 0.1.0
 */
export class TooLong extends Schema.TaggedError<TooLong, { readonly brand: unique symbol }>()(
  "TooLong",
  { length: Schema.Int, maxLength: Schema.Int },
) {
  /** effect-l10n's name for this finding. */
  readonly code = "too-long";
  override get message(): string {
    return `${this.length} characters, over its maxLength of ${this.maxLength}`;
  }
}

/**
 * `unused-message`: nothing in the code the config's `usedIn` lists names a
 * message, by any target's accessor for it.
 *
 * @category reasons
 * @since 0.3.0
 */
export class UnusedMessage extends Schema.TaggedError<
  UnusedMessage,
  { readonly brand: unique symbol }
>()("UnusedMessage", {}) {
  /** effect-l10n's name for this finding. */
  readonly code = "unused-message";
  override get message(): string {
    return "Nothing in the code usedIn lists uses this message";
  }
}

/**
 * `unsupported-feature`: a target can't express part of a message, even
 * by moving it to its accessors (which it doesn't generate).
 *
 * @category reasons
 * @since 0.1.0
 */
export class UnsupportedFeature extends Schema.TaggedError<
  UnsupportedFeature,
  { readonly brand: unique symbol }
>()("UnsupportedFeature", { target: Schema.String, feature: Schema.String }) {
  /** effect-l10n's name for this finding. */
  readonly code = "unsupported-feature";
  override get message(): string {
    return `The ${this.target} target can't express ${this.feature}`;
  }
}

/**
 * `unknown-target`: the config lists a target with no implementation.
 *
 * @category reasons
 * @since 0.1.0
 */
export class UnknownTarget extends Schema.TaggedError<
  UnknownTarget,
  { readonly brand: unique symbol }
>()("UnknownTarget", { target: Schema.String }) {
  /** effect-l10n's name for this finding. */
  readonly code = "unknown-target";
  override get message(): string {
    return `No implementation of the ${this.target} target; list it with its own constructor`;
  }
}

/**
 * `target-failed`: a target failed to emit; the other targets still ran.
 *
 * @category reasons
 * @since 0.1.0
 */
export class TargetFailed extends Schema.TaggedError<
  TargetFailed,
  { readonly brand: unique symbol }
>()("TargetFailed", { target: Schema.String, details: Schema.String }) {
  /** effect-l10n's name for this finding. */
  readonly code = "target-failed";
  override get message(): string {
    return `The ${this.target} target failed: ${this.details}`;
  }
}

/**
 * `translator-failed`: the translator couldn't translate a message, so it
 * got no draft.
 *
 * @category reasons
 * @since 0.1.0
 */
export class TranslatorFailed extends Schema.TaggedError<
  TranslatorFailed,
  { readonly brand: unique symbol }
>()("TranslatorFailed", { details: Schema.String }) {
  /** effect-l10n's name for this finding. */
  readonly code = "translator-failed";
  override get message(): string {
    return `The translator failed: ${this.details}`;
  }
}

/**
 * Why a project was flagged: a reason above, or one from the MessageFormat
 * 2 engine about a message or translation. `Reason.match`, `Reason.guards`
 * and `Reason.isAnyOf` tell them apart by `_tag`.
 *
 * @category reasons
 * @since 0.1.0
 */
export const Reason = Schema.Union([
  InvalidMessageId,
  DuplicateMessageId,
  MessageIdCollision,
  UnknownVariable,
  MissingVariable,
  SelectorMismatch,
  MissingPluralCategory,
  TypeScriptTranslationsDisabled,
  MissingTranslation,
  ExtraTranslation,
  UnknownLocale,
  DuplicateTranslation,
  StaleTranslation,
  UnreviewedTranslation,
  MarkupMismatch,
  Untranslated,
  TooLong,
  UnusedMessage,
  UnsupportedFeature,
  UnknownTarget,
  TargetFailed,
  TranslatorFailed,
  MessageFormatError.Reason,
]).pipe(Schema.toTaggedUnion("_tag"));

/**
 * @category reasons
 * @since 0.1.0
 */
export type Reason = typeof Reason.Type;

/**
 * How seriously to take a finding; `off` drops it.
 *
 * @category models
 * @since 0.1.0
 */
export const Severity = Schema.Literals(["error", "warning", "off"]);

/**
 * @category models
 * @since 0.1.0
 */
export type Severity = typeof Severity.Type;

/**
 * One finding, with where it was found.
 *
 * @category models
 * @since 0.1.0
 */
export class Diagnostic extends Schema.Class<Diagnostic, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-l10n/Diagnostic",
)({
  severity: Schema.Literals(["error", "warning"]),
  reason: Reason,
  file: Schema.optional(Schema.String),
  messageId: Schema.optional(Schema.String),
  locale: Schema.optional(Schema.String),
}) {
  /** The finding's code, as listed in `Reason`. */
  get code(): Reason["code"] {
    return this.reason.code;
  }
  get message(): string {
    return this.reason.message;
  }
}

/**
 * Every finding's code, as `Reason` lists them.
 *
 * @category models
 * @since 0.1.0
 */
export const Code = Schema.Literals([
  "syntax-error",
  "duplicate-option-name",
  "variant-key-mismatch",
  "missing-fallback-variant",
  "missing-selector-annotation",
  "duplicate-declaration",
  "duplicate-variant",
  "unused-local",
  "unreachable-variant",
  "bad-operand",
  "bad-option",
  "bad-variant-key",
  "unsupported-operation",
  "unresolved-variable",
  "unknown-function",
  "bad-selector",
  "invalid-message-id",
  "duplicate-message-id",
  "message-id-collision",
  "unknown-variable",
  "missing-variable",
  "selector-mismatch",
  "missing-plural-category",
  "typescript-translations-disabled",
  "missing-translation",
  "extra-translation",
  "unknown-locale",
  "duplicate-translation",
  "stale-translation",
  "unreviewed-translation",
  "markup-mismatch",
  "untranslated",
  "too-long",
  "unused-message",
  "unsupported-feature",
  "unknown-target",
  "target-failed",
  "translator-failed",
]);

/**
 * @category models
 * @since 0.1.0
 */
export type Code = typeof Code.Type;

/**
 * Severity overrides by code, such as `{ "missing-translation": "warning" }`.
 *
 * @category models
 * @since 0.1.0
 */
export type Overrides = { readonly [K in Code]?: Severity };

/**
 * Severity overrides by code, usually from the project config.
 *
 * @category services
 * @since 0.1.0
 */
export const Severities = Context.Reference<Overrides>(
  "@thomasfosterau/effect-l10n/Diagnostic/Severities",
  { defaultValue: () => ({}) },
);

/**
 * Where a finding was made.
 *
 * @category models
 * @since 0.1.0
 */
export interface Location {
  readonly file?: string;
  readonly messageId?: string;
  readonly locale?: string;
}

/**
 * A finding at its default severity, unless `overrides` changes it; none
 * when it is turned off.
 *
 * @category constructors
 * @since 0.1.0
 */
export const report = (
  overrides: Overrides,
  severity: "error" | "warning",
  reason: Reason,
  location: Location = {},
): Option.Option<Diagnostic> => {
  const effective = overrides[reason.code] ?? severity;
  return effective === "off"
    ? Option.none()
    : Option.some(new Diagnostic({ severity: effective, reason, ...location }));
};
