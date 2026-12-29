// What a generated accessor does with a message's decisions, as reference
// semantics: the tests of each target compare its output with this, and
// this with the reference formatter.
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import * as Str from "effect/String";
import * as DataModel from "../../../messageformat/DataModel";
import { formatToParts, type Part } from "../../../messageformat/Formatter";
import type * as Lowering from "../../Lowering";
import { Dispatch, type Resource } from "./dispatch";
import { digitsOptionsOf } from "./numbers";
import { operandsOf, rulesOf, select } from "./plurals";
import { typesOf } from "./resources";
import { type Selector, World } from "./tree";
import { type ParamType, paramType, resolveSelector, Value } from "./values";

/** A parameter's value. */
export type Input = string | number | boolean | Date | ReadonlyArray<string>;

/** Parameters by name. */
export type Inputs = R.ReadonlyRecord<string, Input>;

const toNumber = (value: Input): number =>
  value instanceof Date ? value.getTime() : Number(value);

/** A parameter as an accessor's type would carry it, if it can. */
const coerce = (value: Input, type: ParamType): Option.Option<Input> =>
  Match.value(type).pipe(
    Match.when("list", () => (Arr.isArray(value) ? Option.some(value) : Option.none())),
    Match.when("text", () => Option.some(value instanceof Date ? value.toString() : String(value))),
    Match.when("instant", () =>
      value instanceof Date
        ? Option.some(value)
        : Option.map(DateTime.make(P.isString(value) ? value : Number(value)), DateTime.toDate),
    ),
    Match.orElse(() => {
      const n = toNumber(value);
      return Number.isNaN(n) ? Option.none() : Option.some(type === "integer" ? Math.trunc(n) : n);
    }),
  );

/** The parameters each as its accessor's type, leaving out any the type can't carry. */
export const coerceAll = (message: Lowering.Message, params: Inputs): Inputs =>
  R.getSomes(
    R.fromEntries(
      Arr.flatMap(message.params, (p) =>
        Option.toArray(
          Option.map(
            R.get(params, p.name),
            (value) => [p.name, coerce(value, paramType(p))] as const,
          ),
        ),
      ),
    ),
  );

const paramNumber = (params: Inputs, name: string): number =>
  Option.match(R.get(params, name), { onNone: () => Number.NaN, onSome: toNumber });

const numberOf = (value: Value, params: Inputs): number =>
  Value.$match(value, {
    Literal: ({ text }) => (Str.isEmpty(text.trim()) ? Number.NaN : Number(text)),
    Fallback: () => Number.NaN,
    Param: ({ name }) => paramNumber(params, name),
    Call: (call) => {
      const operand = Option.match(call.operand, {
        onNone: () => Number.NaN,
        onSome: (o) => numberOf(o, params),
      });
      const literal = (name: string) => {
        const option = call.options[name];
        return P.isTagged(option, "Literal") ? Number(option.value) : 0;
      };
      if (call.fn === "integer") return Math.trunc(operand);
      if (call.fn === "offset") return operand + literal("add") - literal("subtract");
      return operand;
    },
  });

/** The number a selector's value selects by. */
export const selectionOf = (value: Value, params: Inputs): number =>
  Value.$is("Call")(value) && value.fn === "percent"
    ? Number((numberOf(value, params) * 100).toPrecision(15))
    : numberOf(value, params);

const stringOf = (value: Value, params: Inputs): string =>
  Value.$match(value, {
    Literal: ({ text }) => text,
    Fallback: () => "",
    Param: ({ name }) => Option.match(R.get(params, name), { onNone: () => "", onSome: String }),
    Call: (call) =>
      call.fn === "string"
        ? Option.match(call.operand, { onNone: () => "", onSome: (o) => stringOf(o, params) })
        : String(numberOf(value, params)),
  });

const digitsOf = (selector: Selector, n: number): string =>
  new Intl.NumberFormat("en", digitsOptionsOf(selector)).format(n);

/** A number's plural category by the digits a selector shows, from the vendored CLDR rules. */
export const categoryOf = (selector: Selector, n: number, locale: string): string =>
  Option.match(operandsOf(digitsOf(selector, n)), {
    onNone: () => "other",
    onSome: (operands) =>
      select(rulesOf(locale, selector.how === "ordinal" ? "ordinal" : "cardinal"), operands),
  });

/** Whether a selector's number is in a world. */
const isIn = (selector: Selector, n: number, locale: string) => {
  const plural = selector.how === "cardinal" || selector.how === "ordinal";
  return (world: World): boolean =>
    World.$match(world, {
      Equals: ({ key }) =>
        plural && selector.digits ? key === digitsOf(selector, n) : Number(key) === n,
      Category: ({ category }) => category === categoryOf(selector, n, locale),
      Rest: () => true,
    });
};

/**
 * The resource an accessor's decisions lead to, the first world a value is
 * in deciding each. `categoryLocale` picks a plural or ordinal category:
 * the locale whose text it is when that differs from `locale`.
 */
export const evaluate = (
  message: Lowering.Message,
  locale: string,
  dispatch: Dispatch,
  params: Inputs,
  categoryLocale: string = locale,
): Option.Option<Resource> => {
  const declarations = message.locales[locale]?.declarations ?? [];
  const named = R.mapKeys(params, (name) => name.normalize("NFC"));
  const go = (tree: Dispatch): Option.Option<Resource> =>
    Dispatch.$match(tree, {
      Unit: ({ resource }) => Option.some(resource),
      Branch: ({ selector, branches }) => {
        const value = resolveSelector(declarations, R.keys(typesOf(message)), selector.name);
        const text = stringOf(value, named).normalize("NFC");
        const holds =
          selector.how === "string"
            ? (world: World) => !World.$is("Equals")(world) || world.key === text
            : isIn(selector, selectionOf(value, named), categoryLocale);
        return Option.flatMap(
          Arr.findFirst(branches, ({ world }) => holds(world)),
          (branch) => go(branch.tree),
        );
      },
    });
  return go(dispatch);
};

const textOf = (part: Part): string =>
  "source" in part ? `{${part.source}}` : "value" in part ? part.value : "";

/** What a resource's arguments format as, with the reference formatter. */
export const formatArgs = (
  resource: Resource,
  locale: string,
  params: Inputs,
  bidiIsolation: "default" | "none",
) =>
  Effect.forEach(
    resource.args,
    (arg) =>
      Effect.map(
        formatToParts(
          new DataModel.PatternMessage({
            declarations: arg.declarations,
            pattern: [arg.expression],
          }),
          { locale, bidiIsolation, params },
        ),
        ({ value: parts }) =>
          Arr.join(
            // The resource's text has the placeholder's own isolates.
            Arr.map(
              Arr.filter(parts, (part) => part.type !== "bidiIsolation"),
              textOf,
            ),
            "",
          ),
      ),
    { concurrency: 1 },
  );
