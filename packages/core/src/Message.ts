/**
 * `Message.make`: a source-locale message, its MessageFormat 2 pattern, its
 * parameters as `Schema`s (inferred from the pattern when left out) and the
 * notes translators see. Plain data: making a message parses nothing.
 *
 * @since 0.1.0
 */
import * as Effect from "effect/Effect";
import * as Function from "effect/Function";
import type * as Pipeable from "effect/Pipeable";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import type { ParamsOf } from "./messageformat/Params";

const Codec = Schema.declare((input): input is Schema.Top => Schema.isSchema(input), {
  expected: "a Schema",
});

const strings = Schema.Array(Schema.String);

/**
 * A source-locale message.
 *
 * @category models
 * @since 0.1.0
 */
export class Message extends Schema.Class<Message, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-l10n/Message",
)({
  /** The MessageFormat 2 source. */
  source: Schema.String,
  /** An explicit ID, kept when the export is renamed or moved. */
  id: Schema.optionalKey(Schema.String),
  /** The parameters' schemas, by name. */
  params: Schema.optionalKey(Schema.Record(Schema.String, Codec)),
  /** What the message is for, for translators. */
  description: Schema.optionalKey(Schema.String),
  /** Where the message appears. */
  context: Schema.optionalKey(Schema.String),
  /** The most characters a translation may have. */
  maxLength: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
  /** Paths or URLs of screenshots showing the message. */
  screenshots: strings.pipe(Schema.optionalKey, Schema.withConstructorDefault(Effect.succeed([]))),
  /** Whether translators should keep the message as is, such as a brand name. */
  doNotTranslate: Schema.Boolean.pipe(
    Schema.optionalKey,
    Schema.withConstructorDefault(Effect.succeed(false)),
  ),
  /**
   * Whether a person must review each translation before it ships, such as
   * for legal or safety text. Absent means the config's `requiresReview`.
   */
  requiresReview: Schema.optionalKey(Schema.Boolean),
  /** Labels for grouping and filtering. */
  tags: strings.pipe(Schema.optionalKey, Schema.withConstructorDefault(Effect.succeed([]))),
}) {
  // Schema classes inherit `pipe` at run time without declaring it.
  declare readonly pipe: Pipeable.Pipeable["pipe"];
}

declare const ParamsType: unique symbol;
declare const IdType: unique symbol;
declare const DoNotTranslateType: unique symbol;

/**
 * A message whose parameters' types are known: `P` is what formatting it
 * takes. `I` is its explicit `id` (`never` for none, `string` when unknown)
 * and `D` its `doNotTranslate`, so typed translations know its ID and
 * whether it needs translating. It pipes, as Effect's data types do:
 * `message.pipe(Message.annotate({ … }))`.
 *
 * @category models
 * @since 0.1.0
 */
export interface Typed<P, I extends string = string, D extends boolean = boolean> extends Message {
  readonly [ParamsType]?: P;
  readonly [IdType]?: I;
  readonly [DoNotTranslateType]?: D;
}

/**
 * The parameters a message takes.
 *
 * @category type-level
 * @since 0.1.0
 */
export type Params<M> = M extends Typed<infer P> ? P : never;

/**
 * A message's explicit ID: `never` when it has none or it isn't known.
 *
 * @category type-level
 * @since 0.1.0
 */
export type ExplicitId<M> = M extends { readonly [IdType]?: infer I }
  ? string extends I
    ? never
    : Exclude<I, undefined>
  : never;

/**
 * Whether a message is known to be marked `doNotTranslate: true`.
 *
 * @category type-level
 * @since 0.1.0
 */
export type IsDoNotTranslate<M> = M extends { readonly [DoNotTranslateType]?: infer D }
  ? [Exclude<D, undefined>] extends [true]
    ? true
    : false
  : false;

/**
 * A schema for each parameter `S` reads, whose type fits what the pattern
 * reads it as.
 *
 * @category type-level
 * @since 0.1.0
 */
export type ParamSchemas<S extends string> = {
  readonly [K in keyof ParamsOf<S>]: Schema.Top & { readonly Type: ParamsOf<S>[K] };
};

/**
 * What {@link make} takes besides the source.
 *
 * @category models
 * @since 0.1.0
 */
export interface Options<P> {
  readonly id?: string;
  readonly params?: P;
  readonly description?: string;
  readonly context?: string;
  readonly maxLength?: number;
  readonly screenshots?: ReadonlyArray<string>;
  readonly doNotTranslate?: boolean;
  readonly requiresReview?: boolean;
  readonly tags?: ReadonlyArray<string>;
}

type TypesOf<P> = { readonly [K in keyof P]: P[K] extends Schema.Top ? P[K]["Type"] : never };

/**
 * Declares a message. With `params`, each parameter's type is its schema's;
 * without, it is inferred from the pattern. A `maxLength` that isn't a
 * positive integer throws.
 *
 * @category constructors
 * @since 0.1.0
 */
export const make = <
  const S extends string,
  const P extends ParamSchemas<S> = never,
  const I extends string = never,
  const D extends boolean = false,
>(
  source: S,
  options: Options<P> & { readonly id?: I; readonly doNotTranslate?: D } = {},
): Typed<[P] extends [never] ? ParamsOf<S> : TypesOf<P>, I, D> =>
  new Message({
    source,
    ...options,
    screenshots: options.screenshots ?? [],
    tags: options.tags ?? [],
  });

/**
 * Whether a value is a {@link Message}.
 *
 * @category guards
 * @since 0.1.0
 */
export const isMessage = (input: unknown): input is Message => input instanceof Message;

/**
 * Translator notes and other metadata for {@link annotate}.
 *
 * @category models
 * @since 0.1.0
 */
export type Annotations = Omit<Options<never>, "params">;

type IdAfter<I extends string, A> = A extends { readonly id: infer J extends string } ? J : I;

type DoNotTranslateAfter<D extends boolean, A> = A extends {
  readonly doNotTranslate: infer E extends boolean;
}
  ? E
  : D;

/**
 * Sets a message's notes, keeping its parameters' type: the same fields as
 * {@link make}'s options. `screenshots` and `tags` are added to the
 * message's own.
 *
 * @example
 * Mf.message`Hello, ${name}!`.pipe(Message.annotate({ description: "Dashboard header", maxLength: 40 }))
 *
 * @category combinators
 * @since 0.1.0
 */
export const annotate: {
  <const A extends Annotations>(
    annotations: A,
  ): <P, I extends string, D extends boolean>(
    self: Typed<P, I, D>,
  ) => Typed<P, IdAfter<I, A>, DoNotTranslateAfter<D, A>>;
  <P, I extends string, D extends boolean, const A extends Annotations>(
    self: Typed<P, I, D>,
    annotations: A,
  ): Typed<P, IdAfter<I, A>, DoNotTranslateAfter<D, A>>;
} = Function.dual(
  2,
  <P>(self: Typed<P>, annotations: Annotations): Typed<P> =>
    new Message({
      ...Struct.pick(self, [
        "source",
        "id",
        "params",
        "description",
        "context",
        "maxLength",
        "doNotTranslate",
        "requiresReview",
      ]),
      ...annotations,
      screenshots: [...(self.screenshots ?? []), ...(annotations.screenshots ?? [])],
      tags: [...(self.tags ?? []), ...(annotations.tags ?? [])],
    }),
);
