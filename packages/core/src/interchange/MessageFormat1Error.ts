/**
 * Why an ICU MessageFormat 1 message can't be converted: one
 * `MessageFormat1Error` whose tagged `reason` says which.
 *
 * @since 0.3.0
 */
import * as Schema from "effect/Schema";

const offset = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/**
 * The source isn't a well-formed message. `expected` says what belongs at
 * `offset`.
 *
 * @category reasons
 * @since 0.3.0
 */
export class InvalidSyntax extends Schema.TaggedError<
  InvalidSyntax,
  { readonly brand: unique symbol }
>()("InvalidSyntax", { offset, expected: Schema.String }) {
  override get message(): string {
    return `Expected ${this.expected} at ${this.offset}`;
  }
}

/**
 * The message uses something that MessageFormat 2 has no equivalent for.
 *
 * @category reasons
 * @since 0.3.0
 */
export class UnsupportedFeature extends Schema.TaggedError<
  UnsupportedFeature,
  { readonly brand: unique symbol }
>()("UnsupportedFeature", { offset, feature: Schema.String }) {
  override get message(): string {
    return `Can't convert ${this.feature} at ${this.offset}`;
  }
}

/**
 * @category reasons
 * @since 0.3.0
 */
export const Reason = Schema.Union([InvalidSyntax, UnsupportedFeature]).pipe(
  Schema.toTaggedUnion("_tag"),
);

/**
 * @category reasons
 * @since 0.3.0
 */
export type Reason = typeof Reason.Type;

/**
 * A message couldn't be converted; `reason` says why.
 *
 * @category errors
 * @since 0.3.0
 */
export class MessageFormat1Error extends Schema.TaggedError<
  MessageFormat1Error,
  { readonly brand: unique symbol }
>()("MessageFormat1Error", { reason: Reason }) {
  override get message(): string {
    return this.reason.message;
  }
}
