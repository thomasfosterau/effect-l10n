/**
 * `Mf`: a typed builder for MessageFormat 2 messages. Parameters are values,
 * patterns are tagged templates, and selection nests anywhere: the builder
 * lifts it into MF2's top-level `.match`. It makes ordinary `Message`s, so
 * targets and translators see the same MF2 as a hand-written source.
 *
 * @since 0.1.0
 */
import * as Arr from "effect/Array";
import * as Eq from "effect/Equal";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as Pipeable from "effect/Pipeable";
import * as R from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as Types from "effect/Types";
import { Message, type Typed } from "./Message";
import * as DataModel from "./messageformat/DataModel";
import * as DateTime from "./messageformat/internal/functions/datetime";
import * as IntlFunctions from "./messageformat/internal/functions/intl";
import * as Numbers from "./messageformat/internal/functions/number";
import * as Strings from "./messageformat/internal/functions/string";
import type { MessageFunction } from "./messageformat/MessageFunction";
import { serialize } from "./messageformat/Serializer";

/**
 * A variable selected on with two different functions or option sets in one
 * message, which a single `.input` declaration can't express.
 *
 * @category errors
 * @since 0.1.0
 */
export class ConflictingSelector extends Schema.TaggedError<
  ConflictingSelector,
  { readonly brand: unique symbol }
>()("ConflictingSelector", {
  variable: Schema.String,
}) {
  override get message(): string {
    return `$${this.variable} is selected on with different annotations`;
  }
}

interface TextNode {
  readonly _tag: "Text";
  readonly text: string;
}

interface PlaceholderNode {
  readonly _tag: "Placeholder";
  readonly name: string;
  readonly annotation: Option.Option<DataModel.FunctionRef>;
}

interface MarkupNode {
  readonly _tag: "Markup";
  readonly name: string;
  readonly options: DataModel.Options;
  /** None for a standalone element. */
  readonly children: Option.Option<ReadonlyArray<Node>>;
}

interface MatchNode {
  readonly _tag: "Match";
  readonly name: string;
  readonly annotation: DataModel.FunctionRef;
  readonly cases: ReadonlyArray<readonly [key: string, body: ReadonlyArray<Node>]>;
  readonly other: ReadonlyArray<Node>;
}

/**
 * One element of a {@link Piece}.
 *
 * @category models
 * @since 0.1.0
 */
export type Node = TextNode | PlaceholderNode | MarkupNode | MatchNode;

/**
 * No parameters.
 *
 * @category type-level
 * @since 0.1.0
 */
export type None = Record<string, never>;

declare const ParamsType: unique symbol;

/**
 * A fragment of a pattern: text, placeholders, markup and selections. `P`
 * is the parameters it reads.
 *
 * @category models
 * @since 0.1.0
 */
export interface Piece<out P = None> extends Pipeable.Pipeable {
  readonly [ParamsType]?: Types.Covariant<P>;
  readonly nodes: ReadonlyArray<Node>;
}

/**
 * A parameter, with the function that formats it if any. Used in a pattern
 * it is a placeholder; it can also be selected on and passed as an option.
 *
 * @category models
 * @since 0.1.0
 */
export interface Variable<N extends string, A, Extra = unknown> extends Piece<
  { readonly [K in N]: A } & Extra
> {
  readonly name: N;
  readonly annotation: Option.Option<DataModel.FunctionRef>;
}

/**
 * Any variable, whatever its name and type.
 *
 * @category models
 * @since 0.1.0
 */
export type AnyVariable = Variable<string, unknown>;

class PieceImpl extends Pipeable.Class {
  constructor(readonly nodes: ReadonlyArray<Node>) {
    super();
  }
}

class VariableImpl<N extends string> extends Pipeable.Class {
  readonly nodes: ReadonlyArray<Node>;
  constructor(
    readonly name: N,
    readonly annotation: Option.Option<DataModel.FunctionRef>,
  ) {
    super();
    this.nodes = [{ _tag: "Placeholder", name, annotation }];
  }
}

/**
 * What a template hole or a case may hold.
 *
 * @category models
 * @since 0.1.0
 */
export type Part = string | number | Piece<unknown>;

/**
 * The parameters a part reads, or `never` if it reads none.
 *
 * @category type-level
 * @since 0.1.0
 */
export type ParamsOf<X> = X extends Piece<infer A> ? (A extends None ? never : A) : never;

/**
 * Parameters read by several parts, combined; {@link None} when there are
 * none.
 *
 * @category type-level
 * @since 0.1.0
 */
export type Merge<U> = [U] extends [never] ? None : Types.Simplify<Types.UnionToIntersection<U>>;

/** `C`'s own keys, without the index signatures of the type it was checked against. */
type KnownKeys<C> = keyof {
  readonly [K in keyof C as string extends K ? never : `${number}` extends K ? never : K]: K;
};

/** Parameters a variable's options read, beside its own. */
type ExtraOf<U> = [U] extends [never] ? unknown : Types.UnionToIntersection<U>;

type ParamsOfAll<C> = { readonly [K in KnownKeys<C>]-?: ParamsOf<C[K]> }[KnownKeys<C>];

/** An option's value: a literal, or a variable whose value is read. */
type OptionValue = string | number | boolean | AnyVariable;

type OptionInput<O> = {
  readonly [K in keyof O]?: Extract<O[K], string | number | boolean> | AnyVariable;
};

/** Forbids keys of `C` that aren't `K`, which generic inference otherwise allows. */
type Only<C, K extends string> = {
  readonly [X in Exclude<`${Exclude<KnownKeys<C>, symbol>}`, K>]: never;
};

const isPiece = (part: Part): part is Piece<unknown> => P.isObject(part);

const isVariable = (value: OptionValue): value is AnyVariable => P.isObject(value);

const nodesOf = (part: Part): ReadonlyArray<Node> =>
  isPiece(part) ? part.nodes : [{ _tag: "Text", text: String(part) }];

const operand = (value: OptionValue): DataModel.Operand =>
  isVariable(value)
    ? new DataModel.VariableRef({ name: value.name })
    : new DataModel.Literal({ value: String(value) });

const optionsOf = (options: R.ReadonlyRecord<string, OptionValue>): DataModel.Options =>
  R.map(options, operand);

const Unannotated = Schema.Union([Schema.String, Schema.Finite, Schema.Boolean, Schema.BigInt]);

/**
 * A parameter used as it is: `{$name}`, of any type a placeholder without a
 * function formats. A schema narrows its type, such as
 * `Schema.Literals(["female", "male"])` for a {@link select}.
 *
 * @category parameters
 * @since 0.1.0
 */
export const param = <const N extends string, S extends Schema.Top = typeof Unannotated>(
  name: N,
  _schema?: S,
): Variable<N, S["Type"]> => new VariableImpl(name, Option.none());

/**
 * A parameter formatted by a function, such as `{$count :integer}`: give it
 * a name for a new parameter or a {@link Variable} to format another way.
 * Options are checked against the function's; an option's value may be a
 * {@link Variable}, whose parameter the result then reads too.
 *
 * @category parameters
 * @since 0.1.0
 */
export const call =
  <Operand, Options>(fn: MessageFunction<Operand, Options>) =>
  <const N extends string, const O extends OptionInput<Options> = None>(
    target: N | Variable<N, unknown>,
    options?: O & Only<O, keyof Options & string>,
  ): Variable<N, Exclude<Operand, undefined>, ExtraOf<ParamsOfAll<O>>> =>
    new VariableImpl(
      P.isString(target) ? target : target.name,
      Option.some(new DataModel.FunctionRef({ name: fn.name, options: optionsOf(options ?? {}) })),
    );

/**
 * `{$name :string}`.
 *
 * @category functions
 * @since 0.1.0
 */
export const string = call(Strings.string);

/**
 * `{$name :number}`.
 *
 * @category functions
 * @since 0.1.0
 */
export const number = call(Numbers.number);

/**
 * `{$name :integer}`.
 *
 * @category functions
 * @since 0.1.0
 */
export const integer = call(Numbers.integer);

/**
 * `{$name :offset add=1}`.
 *
 * @category functions
 * @since 0.1.0
 */
export const offset = call(Numbers.offset);

/**
 * `{$name :percent}`.
 *
 * @category functions
 * @since 0.1.0
 */
export const percent = call(Numbers.percent);

/**
 * `{$name :currency currency=EUR}`.
 *
 * @category functions
 * @since 0.1.0
 */
export const currency = call(Numbers.currency);

/**
 * `{$name :unit unit=kilometer}`.
 *
 * @category functions
 * @since 0.1.0
 */
export const unit = call(Numbers.unit);

/**
 * `{$name :datetime}`.
 *
 * @category functions
 * @since 0.1.0
 */
export const datetime = call(DateTime.datetime);

/**
 * `{$name :date}`.
 *
 * @category functions
 * @since 0.1.0
 */
export const date = call(DateTime.date);

/**
 * `{$name :time}`.
 *
 * @category functions
 * @since 0.1.0
 */
export const time = call(DateTime.time);

/**
 * `{$name :l10n:list}`: an array of strings as "Ana, Ben and Cy".
 *
 * @category functions
 * @since 0.1.0
 */
export const list = call(IntlFunctions.list);

/**
 * `{$name :l10n:relativeTime unit=day}`: "in 3 days" or "3 days ago".
 *
 * @category functions
 * @since 0.1.0
 */
export const relativeTime = call(IntlFunctions.relativeTime);

/**
 * Parts joined into one fragment, for patterns built in code.
 *
 * @category patterns
 * @since 0.1.0
 */
export const concat = <const A extends ReadonlyArray<Part>>(
  ...parts: A
): Piece<Merge<ParamsOf<A[number]>>> => new PieceImpl(Arr.flatMap(parts, nodesOf));

/**
 * A pattern fragment: `` Mf.t`${count} items` ``. Its parameters are those
 * of every hole.
 *
 * @category patterns
 * @since 0.1.0
 */
export const t = <const A extends ReadonlyArray<Part>>(
  strings: TemplateStringsArray,
  ...parts: A
): Piece<Merge<ParamsOf<A[number]>>> =>
  new PieceImpl(
    Arr.flatMap(strings, (text, i) => [
      ...nodesOf(text),
      ...Option.match(Arr.get(parts, i), { onNone: () => [], onSome: nodesOf }),
    ]),
  );

/**
 * Markup around a fragment: `{#link href=$url}terms{/link}`.
 *
 * @category patterns
 * @since 0.1.0
 */
export const markup = <
  const C extends Part,
  const O extends R.ReadonlyRecord<string, OptionValue> = None,
>(
  name: string,
  children: C,
  options?: O,
): Piece<Merge<ParamsOf<C> | ParamsOfAll<O>>> =>
  new PieceImpl([
    {
      _tag: "Markup",
      name,
      options: optionsOf(options ?? {}),
      children: Option.some(nodesOf(children)),
    },
  ]);

/**
 * A standalone markup element: `{#br /}`.
 *
 * @category patterns
 * @since 0.1.0
 */
export const standalone = <const O extends R.ReadonlyRecord<string, OptionValue> = None>(
  name: string,
  options?: O,
): Piece<Merge<ParamsOfAll<O>>> =>
  new PieceImpl([
    { _tag: "Markup", name, options: optionsOf(options ?? {}), children: Option.none() },
  ]);

/**
 * A CLDR plural category, or an exact number such as `"0"`.
 *
 * @category selection
 * @since 0.1.0
 */
export type PluralKey = "zero" | "one" | "two" | "few" | "many" | `${number}`;

/**
 * The fragments a selection chooses from, by key; `other` is required.
 *
 * @category selection
 * @since 0.1.0
 */
export type Cases<K extends string> = { readonly other: Part } & { readonly [X in K]?: Part };

/**
 * The fragments a {@link select} chooses from: {@link Cases}, or a case for
 * every key when the keys are a known set, which leaves nothing for `other`.
 *
 * @category selection
 * @since 0.2.0
 */
export type SelectCases<K extends string> =
  | Cases<K>
  | (None extends { readonly [X in K]: Part } ? never : { readonly [X in K]: Part });

type Target = string | AnyVariable;

const matchOn = (
  target: Target,
  fallback: string,
  extra: DataModel.Options,
  cases: R.ReadonlyRecord<string, Part>,
): MatchNode => {
  const entries = R.toEntries(cases);
  // Without `other`, the cases are every key, so the last one can be `*`.
  const last = Option.orElse(
    Arr.findFirst(entries, ([key]) => key === "other"),
    () => Arr.last(entries),
  );
  const base = P.isString(target)
    ? new DataModel.FunctionRef({ name: fallback })
    : Option.getOrElse(target.annotation, () => new DataModel.FunctionRef({ name: fallback }));
  return {
    _tag: "Match",
    name: P.isString(target) ? target : target.name,
    annotation: new DataModel.FunctionRef({
      name: base.name,
      options: { ...base.options, ...extra },
    }),
    cases: Arr.filterMap(entries, ([key, part]) =>
      Option.exists(last, ([lastKey]) => lastKey === key)
        ? Result.failVoid
        : Result.succeed([key, nodesOf(part)] as const),
    ),
    other: Option.match(last, { onNone: () => [], onSome: ([, part]) => nodesOf(part) }),
  };
};

type Selected<V, A> = V extends string ? { readonly [K in V]: A } : ParamsOf<V>;

/**
 * Chooses a fragment by a number's plural category, or an exact value.
 * Without a function of its own, the variable is selected as `:number`.
 *
 * @category selection
 * @since 0.1.0
 */
export const plural = <const V extends Target, const C extends Cases<PluralKey>>(
  target: V,
  cases: C & Only<C, PluralKey | "other">,
): Piece<Merge<Selected<V, number> | ParamsOfAll<C>>> =>
  new PieceImpl([matchOn(target, "number", {}, cases)]);

/**
 * Chooses a fragment by a number's ordinal category (`1st`, `2nd`): its
 * function with `select=ordinal`.
 *
 * @category selection
 * @since 0.1.0
 */
export const ordinal = <const V extends Target, const C extends Cases<PluralKey>>(
  target: V,
  cases: C & Only<C, PluralKey | "other">,
): Piece<Merge<Selected<V, number> | ParamsOfAll<C>>> =>
  new PieceImpl([
    matchOn(target, "number", { select: new DataModel.Literal({ value: "ordinal" }) }, cases),
  ]);

/**
 * The keys a {@link select} on `V` takes: its literal values, if its type is
 * a union of string literals.
 *
 * @category selection
 * @since 0.1.0
 */
export type KeysOf<V> =
  V extends Variable<string, infer A>
    ? [A] extends [string]
      ? string extends A
        ? string
        : A
      : string
    : string;

/**
 * Chooses a fragment by a string, such as a parameter declared with
 * `Mf.param("tone", Schema.Literals(["formal", "casual"]))`, whose keys are
 * then checked. Without a function of its own, the variable is selected as
 * `:string`; give it a custom selector with {@link call}.
 *
 * When every key has a case, `other` can be left out: the last case given is
 * then used for any unexpected value, and is written as the catch-all `*`
 * variant. JavaScript puts whole-number keys such as `"1"` before the others,
 * whatever order they are written in.
 *
 * @category selection
 * @since 0.1.0
 */
export const select = <const V extends Target, const C extends SelectCases<KeysOf<V>>>(
  target: V,
  cases: C & Only<C, KeysOf<V> | "other">,
): Piece<Merge<Selected<V, string> | ParamsOfAll<C>>> =>
  new PieceImpl([matchOn(target, "string", {}, cases)]);

// Lowering: selections anywhere in the tree become one top-level `.match`
// over every selected variable, with a variant per combination of keys.

const matchesIn = (nodes: ReadonlyArray<Node>): ReadonlyArray<MatchNode> =>
  Arr.flatMap(
    nodes,
    Match.type<Node>().pipe(
      Match.tagsExhaustive({
        Text: () => [],
        Placeholder: () => [],
        Markup: (node) => Option.match(node.children, { onNone: () => [], onSome: matchesIn }),
        Match: (node) => [
          node,
          ...Arr.flatMap(node.cases, ([, body]) => matchesIn(body)),
          ...matchesIn(node.other),
        ],
      }),
    ),
  );

interface Selector {
  readonly name: string;
  readonly annotation: DataModel.FunctionRef;
  readonly keys: ReadonlyArray<string>;
}

const selectorsOf = (nodes: ReadonlyArray<Node>): ReadonlyArray<Selector> => {
  const matches = matchesIn(nodes);
  return Arr.map(
    Arr.dedupeWith(matches, (a, b) => a.name === b.name),
    (first) => {
      const same = Arr.filter(matches, (m) => m.name === first.name);
      if (!Arr.every(same, (m) => Eq.equals(m.annotation, first.annotation))) {
        throw new ConflictingSelector({ variable: first.name });
      }
      return {
        name: first.name,
        annotation: first.annotation,
        keys: Arr.dedupe(Arr.flatMap(same, (m) => Arr.map(m.cases, ([key]) => key))),
      };
    },
  );
};

type Element = DataModel.Pattern[number];

const render = (
  nodes: ReadonlyArray<Node>,
  choice: R.ReadonlyRecord<string, string>,
  inputs: R.ReadonlyRecord<string, DataModel.FunctionRef>,
): ReadonlyArray<Element> =>
  Arr.flatMap(
    nodes,
    Match.type<Node>().pipe(
      Match.tagsExhaustive({
        Text: (node): ReadonlyArray<Element> => [node.text],
        Placeholder: (node): ReadonlyArray<Element> => {
          const arg = new DataModel.VariableRef({ name: node.name });
          // A placeholder formatted as its `.input` declares reads it bare.
          const own = Option.filter(
            node.annotation,
            (fn) => !Option.exists(R.get(inputs, node.name), (input) => Eq.equals(input, fn)),
          );
          return [
            Option.match(own, {
              onNone: () => new DataModel.VariableExpression({ arg }),
              onSome: (fn) => new DataModel.VariableExpression({ arg, function: fn }),
            }),
          ];
        },
        Markup: (node): ReadonlyArray<Element> =>
          Option.match(node.children, {
            onNone: () => [
              new DataModel.Markup({ kind: "standalone", name: node.name, options: node.options }),
            ],
            onSome: (children) => [
              new DataModel.Markup({ kind: "open", name: node.name, options: node.options }),
              ...render(children, choice, inputs),
              new DataModel.Markup({ kind: "close", name: node.name }),
            ],
          }),
        Match: (node): ReadonlyArray<Element> =>
          render(
            Option.getOrElse(
              Option.map(
                Arr.findFirst(node.cases, ([key]) => key === choice[node.name]),
                ([, body]) => body,
              ),
              () => node.other,
            ),
            choice,
            inputs,
          ),
      }),
    ),
  );

/** Joins adjacent text and drops empty text, which the data model forbids. */
const normalise = (elements: ReadonlyArray<Element>): DataModel.Pattern =>
  Arr.reduce(elements, Arr.empty<Element>(), (out, element) => {
    if (!P.isString(element)) return [...out, element];
    if (element === "") return out;
    return Option.match(Option.filter(Arr.last(out), P.isString), {
      onNone: () => [...out, element],
      onSome: (last) => [...Arr.dropRight(out, 1), last + element],
    });
  });

/** A selector's keys, then the catch-all (none). */
const keysOf = (selector: Selector): Arr.NonEmptyReadonlyArray<Option.Option<string>> =>
  Arr.append(Arr.map(selector.keys, Option.some), Option.none());

const combinations = (
  selectors: Arr.NonEmptyReadonlyArray<Selector>,
): Arr.NonEmptyReadonlyArray<Arr.NonEmptyReadonlyArray<Option.Option<string>>> =>
  Arr.reduce(
    Arr.tailNonEmpty(selectors),
    Arr.map(keysOf(Arr.headNonEmpty(selectors)), Arr.of),
    (acc, selector) =>
      Arr.flatMap(acc, (combo) => Arr.map(keysOf(selector), (key) => Arr.append(combo, key))),
  );

const keyOf = (key: Option.Option<string>): DataModel.Key =>
  Option.match(key, {
    onNone: () => new DataModel.CatchallKey({}),
    onSome: (value) => new DataModel.Literal({ value }),
  });

/**
 * The MF2 data model of a fragment. Throws {@link ConflictingSelector} if
 * one variable is selected on two ways.
 *
 * @category conversions
 * @since 0.1.0
 */
export const toModel = (self: Piece<unknown>): DataModel.Message => {
  const selectors = selectorsOf(self.nodes);
  if (!Arr.isReadonlyArrayNonEmpty(selectors)) {
    return new DataModel.PatternMessage({ pattern: normalise(render(self.nodes, {}, {})) });
  }
  const inputs = R.fromEntries(Arr.map(selectors, (s) => [s.name, s.annotation] as const));
  return new DataModel.SelectMessage({
    declarations: Arr.map(
      selectors,
      (s) =>
        new DataModel.InputDeclaration({
          value: new DataModel.VariableExpression({
            arg: new DataModel.VariableRef({ name: s.name }),
            function: s.annotation,
          }),
        }),
    ),
    selectors: Arr.map(selectors, (s) => new DataModel.VariableRef({ name: s.name })),
    variants: Arr.map(combinations(selectors), (combo) => {
      const choice = R.getSomes(
        R.fromEntries(Arr.zipWith(selectors, combo, (s, key) => [s.name, key] as const)),
      );
      return new DataModel.Variant({
        keys: Arr.map(combo, keyOf),
        value: normalise(render(self.nodes, choice, inputs)),
      });
    }),
  });
};

/**
 * The MF2 source of a fragment.
 *
 * @category conversions
 * @since 0.1.0
 */
export const toSource = (self: Piece<unknown>): string => serialize(toModel(self));

/**
 * A message from a fragment. Add translator notes with `Message.annotate`.
 *
 * @category constructors
 * @since 0.1.0
 */
export const toMessage = <A>(self: Piece<A>): Typed<A> =>
  new Message({ source: toSource(self), screenshots: [], tags: [] });

/**
 * A message from a template: `` Mf.message`Hello, ${name}!` ``.
 *
 * @category constructors
 * @since 0.1.0
 */
export const message = <const A extends ReadonlyArray<Part>>(
  strings: TemplateStringsArray,
  ...parts: A
): Typed<Merge<ParamsOf<A[number]>>> => toMessage(t(strings, ...parts));
