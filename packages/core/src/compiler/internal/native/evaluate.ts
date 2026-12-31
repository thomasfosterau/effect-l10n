// What a generated accessor does with a message's decisions, as reference
// semantics: the tests of each target compare its output with this, and
// this with the reference formatter.
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as String from "effect/String";
import * as DataModel from "../../../messageformat/DataModel";
import { formatToParts, type Part } from "../../../messageformat/Formatter";
import * as Lowering from "../../Lowering";
import { Dispatch, type Resource } from "./dispatch";
import { digitsOptionsOf } from "./numbers";
import { operandsOf, rulesOf, select } from "./plurals";
import { typesOf } from "./resources";
import { type Selector, World } from "./tree";
import { type ParamType, paramType, resolveSelector, Value } from "./values";

/** A parameter's value. */
export type Input = string | number | boolean | Date | ReadonlyArray<string>;

/** Parameters by name. */
export type Inputs = Record.ReadonlyRecord<string, Input>;

const toNumber = (value: Input): number =>
  value instanceof Date ? value.getTime() : Number(value);

/** A parameter as an accessor's type would carry it, if it can. */
const coerce = (value: Input, type: ParamType): Option.Option<Input> =>
  Match.value(type).pipe(
    Match.when("list", () => (Array.isArray(value) ? Option.some(value) : Option.none())),
    Match.when("text", () =>
      Option.some(value instanceof Date ? value.toString() : globalThis.String(value)),
    ),
    Match.when("instant", () =>
      value instanceof Date
        ? Option.some(value)
        : Option.map(
            DateTime.make(Predicate.isString(value) ? value : Number(value)),
            DateTime.toDate,
          ),
    ),
    Match.orElse(() => {
      const count = toNumber(value);
      return Number.isNaN(count)
        ? Option.none()
        : Option.some(type === "integer" ? Math.trunc(count) : count);
    }),
  );

/** The parameters each as its accessor's type, leaving out any the type can't carry. */
export const coerceAll = (message: Lowering.Message, params: Inputs): Inputs =>
  Record.getSomes(
    Record.fromEntries(
      Array.flatMap(message.params, (param) =>
        Option.toArray(
          Option.map(
            Record.get(params, param.name),
            (value) => [param.name, coerce(value, paramType(param))] as const,
          ),
        ),
      ),
    ),
  );

const paramNumber = (params: Inputs, name: string): number =>
  Option.match(Record.get(params, name), { onNone: () => Number.NaN, onSome: toNumber });

const numberOf = (value: Value, params: Inputs): number =>
  Value.$match(value, {
    Literal: ({ text }) => (String.isEmpty(text.trim()) ? Number.NaN : Number(text)),
    Fallback: () => Number.NaN,
    Param: ({ name }) => paramNumber(params, name),
    Call: (call) => {
      const operand = Option.match(call.operand, {
        onNone: () => Number.NaN,
        onSome: (options) => numberOf(options, params),
      });
      const literal = (name: string) => {
        const option = call.options[name];
        return Predicate.isTagged(option, "Literal") ? Number(option.value) : 0;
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
    Param: ({ name }) =>
      Option.match(Record.get(params, name), { onNone: () => "", onSome: globalThis.String }),
    Call: (call) =>
      call.fn === "string"
        ? Option.match(call.operand, {
            onNone: () => "",
            onSome: (options) => stringOf(options, params),
          })
        : globalThis.String(numberOf(value, params)),
  });

const digitsOf = (selector: Selector, count: number): string =>
  new Intl.NumberFormat("en", digitsOptionsOf(selector)).format(count);

/** A number's plural category by the digits a selector shows, from the vendored CLDR rules. */
export const categoryOf = (selector: Selector, count: number, locale: string): string =>
  Option.match(operandsOf(digitsOf(selector, count)), {
    onNone: () => "other",
    onSome: (operands) =>
      select(rulesOf(locale, selector.how === "ordinal" ? "ordinal" : "cardinal"), operands),
  });

/** Whether a selector's number is in a world. */
const isIn = (selector: Selector, count: number, locale: string) => {
  const plural = selector.how === "cardinal" || selector.how === "ordinal";
  return (world: World): boolean =>
    World.$match(world, {
      Equals: ({ key }) =>
        plural && selector.digits ? key === digitsOf(selector, count) : Number(key) === count,
      Category: ({ category }) => category === categoryOf(selector, count, locale),
      Rest: () => true,
    });
};

/**
 * The resource an accessor's decisions lead to, the first world a value is
 * in deciding each.
 */
export const evaluate = (
  message: Lowering.Message,
  locale: string,
  dispatch: Dispatch,
  params: Inputs,
): Option.Option<Resource> => {
  const lowered = message.locales[locale];
  const declarations = lowered?.declarations ?? [];
  const formatLocale = lowered === undefined ? locale : Lowering.formatLocale(lowered);
  const named = Record.mapKeys(params, (name) => name.normalize("NFC"));
  const go = (tree: Dispatch): Option.Option<Resource> =>
    Dispatch.$match(tree, {
      Unit: ({ resource }) => Option.some(resource),
      Branch: ({ selector, branches }) => {
        const value = resolveSelector(declarations, Record.keys(typesOf(message)), selector.name);
        const text = stringOf(value, named).normalize("NFC");
        const holds =
          selector.how === "string"
            ? (world: World) => !World.$is("Equals")(world) || world.key === text
            : isIn(selector, selectionOf(value, named), formatLocale);
        return Option.flatMap(
          Array.findFirst(branches, ({ world }) => holds(world)),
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
          Array.join(
            // The resource's text has the placeholder's own isolates.
            Array.map(
              Array.filter(parts, (part) => part.type !== "bidiIsolation"),
              textOf,
            ),
            "",
          ),
      ),
    { concurrency: 1 },
  );
