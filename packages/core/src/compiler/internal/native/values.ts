// What a message's expressions resolve to, statically: literals, parameters
// and function calls with their effective options, as the reference
// formatter would resolve them. The accessors' generators and the tests'
// simulators read this model.
import type * as Ir from "../../Ir";
import type * as DataModel from "../../../messageformat/DataModel";
import { directionOf, fallbackOf } from "../../../messageformat/Formatter";
import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { Unit as RelativeTimeUnit } from "./relativeTime";

/** What a parameter holds, which each target has its own type for. */
export type ParamType = "text" | "integer" | "number" | "instant" | "list";

/** An option's value: a literal, or what a variable resolves to. */
export type OptionValue = Data.TaggedEnum<{
  Literal: { readonly value: string };
  Variable: { readonly value: Value };
}>;
export const OptionValue = Data.taggedEnum<OptionValue>();

/** A resolved expression. */
export type Value = Data.TaggedEnum<{
  Literal: { readonly text: string };
  Param: { readonly name: string };
  Fallback: { readonly source: string };
  Call: {
    readonly fn: string;
    readonly operand: Option.Option<Value>;
    /** Explicit options merged over what the operand passes on. */
    readonly options: Record.ReadonlyRecord<string, OptionValue>;
    /** `u:dir`, if set. */
    readonly dir: Option.Option<string>;
    /** Whether it can select: not when it was passed a literal-only option. */
    readonly selects: boolean;
  };
}>;
export const Value = Data.taggedEnum<Value>();

const numberOptions = [
  "signDisplay",
  "useGrouping",
  "minimumIntegerDigits",
  "minimumFractionDigits",
  "maximumFractionDigits",
  "minimumSignificantDigits",
  "maximumSignificantDigits",
  "trailingZeroDisplay",
  "roundingPriority",
  "roundingIncrement",
  "roundingMode",
];

/** Each default function's options, and those it reads from its operand. */
const functions: Record.ReadonlyRecord<
  string,
  { readonly options: ReadonlyArray<string>; readonly inherit?: ReadonlyArray<string> }
> = {
  string: { options: [] },
  number: { options: ["select", ...numberOptions] },
  integer: {
    options: [
      "select",
      "signDisplay",
      "useGrouping",
      "minimumIntegerDigits",
      "maximumSignificantDigits",
    ],
  },
  offset: { options: ["add", "subtract"] },
  percent: {
    options: Array.filter(
      numberOptions,
      (numberOption) =>
        numberOption !== "minimumIntegerDigits" && numberOption !== "roundingIncrement",
    ),
  },
  currency: {
    options: [
      "currency",
      "currencySign",
      "currencyDisplay",
      "useGrouping",
      "minimumIntegerDigits",
      "minimumSignificantDigits",
      "maximumSignificantDigits",
      "trailingZeroDisplay",
      "roundingPriority",
      "roundingIncrement",
      "roundingMode",
      "fractionDigits",
    ],
  },
  unit: {
    options: [
      "unit",
      "usage",
      "unitDisplay",
      ...Array.filter(numberOptions, (numberOption) => numberOption !== "trailingZeroDisplay"),
    ],
  },
  datetime: {
    options: [
      "dateFields",
      "dateLength",
      "timePrecision",
      "timeZoneStyle",
      "hour12",
      "timeZone",
      "calendar",
    ],
    inherit: ["timeZone", "calendar", "hour12"],
  },
  date: {
    options: ["fields", "length", "timeZone", "calendar"],
    inherit: ["timeZone", "calendar"],
  },
  time: {
    options: ["precision", "timeZoneStyle", "hour12", "timeZone", "calendar"],
    inherit: ["timeZone", "calendar", "hour12"],
  },
  "l10n:list": { options: ["type", "style"] },
  "l10n:relativeTime": { options: ["unit", "numeric", "style"] },
};

/** Whether the accessors format a function; any other falls back. */
export const formats = (fn: string): boolean => Record.has(functions, fn);

const numeric = ["number", "integer", "offset", "percent", "currency", "unit"];
const temporal = ["datetime", "date", "time"];

/** Whether a function formats numbers or dates and times. */
export const isNumeric = (fn: string): boolean => Array.contains(numeric, fn);
export const isTemporal = (fn: string): boolean => Array.contains(temporal, fn);

/** Whether a function's operand is a number, though its result may not select. */
const readsNumber = (fn: string): boolean => isNumeric(fn) || fn === "l10n:relativeTime";

/** The options a call passes on to a function that takes it as its operand. */
export const passedOn = (value: Value): Record.ReadonlyRecord<string, OptionValue> => {
  if (!Value.$is("Call")(value)) return {};
  // `:offset` passes on its operand's options, not its own.
  if (value.fn === "offset")
    return Option.match(value.operand, { onNone: () => ({}), onSome: passedOn });
  return value.options;
};

const isUOption = (name: string) => name.startsWith("u:");

interface Scope {
  readonly declarations: ReadonlyArray<DataModel.Declaration>;
  /** The message's parameters: any other variable falls back. */
  readonly params: ReadonlyArray<string>;
  readonly seen: ReadonlyArray<string>;
}

const paramOrFallback = (scope: Scope, name: string): Value =>
  Array.contains(scope.params, name)
    ? Value.Param({ name })
    : Value.Fallback({ source: `$${name}` });

const resolveVariable = (scope: Scope, name: string): Value => {
  const nfc = name.normalize("NFC");
  if (Array.contains(scope.seen, nfc)) return Value.Fallback({ source: `$${name}` });
  const inner: Scope = { ...scope, seen: [...scope.seen, nfc] };
  return Option.match(
    Array.findFirst(scope.declarations, (declaration) => declaration.name.normalize("NFC") === nfc),
    {
      onNone: (): Value => paramOrFallback(scope, nfc),
      onSome: (declaration): Value => {
        const resolved =
          declaration.type === "input"
            ? resolveWith(inner, declaration.value, (other) =>
                other.normalize("NFC") === nfc
                  ? paramOrFallback(scope, nfc)
                  : resolveVariable(inner, other),
              )
            : resolveWith(inner, declaration.value, (other) => resolveVariable(inner, other));
        // A variable whose value fell back falls back to its own name.
        return Value.$is("Fallback")(resolved) ? Value.Fallback({ source: `$${name}` }) : resolved;
      },
    },
  );
};

const resolveWith = (
  scope: Scope,
  expression: DataModel.Expression,
  variable: (name: string) => Value,
): Value => {
  const operand: Option.Option<Value> =
    "arg" in expression
      ? Option.some(
          expression.arg.type === "literal"
            ? Value.Literal({ text: expression.arg.value })
            : variable(expression.arg.name),
        )
      : Option.none();
  const fn = expression.function;
  if (fn === undefined) {
    return Option.getOrElse(operand, (): Value =>
      Value.Fallback({ source: fallbackOf(expression) }),
    );
  }
  const spec = Record.get(functions, fn.name);
  if (
    Option.isNone(spec) ||
    Option.exists(operand, (value) => Value.$is("Fallback")(value) && fn.name !== "string")
  ) {
    return Value.Fallback({ source: fallbackOf(expression) });
  }
  const inherit = spec.value.inherit ?? spec.value.options;
  const inherited = Option.match(operand, {
    onNone: () => ({}),
    onSome: (value) => Record.filter(passedOn(value), (_, name) => Array.contains(inherit, name)),
  });
  const explicit = Record.map(
    Record.filter(
      fn.options,
      (_, name) => !isUOption(name) && Array.contains(spec.value.options, name),
    ),
    (option): OptionValue =>
      option.type === "literal"
        ? OptionValue.Literal({ value: option.value })
        : OptionValue.Variable({ value: variable(option.name) }),
  );
  const dir = Option.flatMap(Option.fromUndefinedOr(fn.options["u:dir"]), (value) =>
    value.type === "literal" ? Option.some(value.value) : Option.none(),
  );
  // `select` is literal-only: a value can't pass it on, and selecting then fails.
  const rejected = Record.has(inherited, "select") && !Record.has(explicit, "select");
  const options = Record.remove({ ...inherited, ...explicit }, rejected ? "select" : "");
  return fails(fn.name, operand, options)
    ? Value.Fallback({ source: fallbackOf(expression) })
    : Value.Call({ fn: fn.name, operand, options, dir, selects: !rejected });
};

const numberLiteral = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][-+]?\d+)?$/;
const dateTimeLiteral =
  /^(?!0000)\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))?)?$/;

type Options = Record.ReadonlyRecord<string, OptionValue>;

const offsetFails = (options: Options): boolean => {
  const deltas = Array.filter(["add", "subtract"], (name) => Record.has(options, name));
  return (
    deltas.length !== 1 ||
    Array.some(deltas, (name) => {
      const option = options[name];
      return !OptionValue.$is("Literal")(option) || !/^(?:0|[1-9]\d?)$/.test(option.value);
    })
  );
};

const relativeTimeFails = (options: Options): boolean => {
  const unit = options["unit"];
  return (
    unit === undefined ||
    (OptionValue.$is("Literal")(unit) && !Schema.is(RelativeTimeUnit)(unit.value))
  );
};

/** Whether a function fails on its operand and options, for those that need more than a well-formed operand. */
const failures: Record.ReadonlyRecord<string, (operand: Value, options: Options) => boolean> = {
  offset: (_, options) => offsetFails(options),
  currency: (_, options) => !Record.has(options, "currency"),
  unit: (_, options) => !Record.has(options, "unit") || Record.has(options, "usage"),
  "l10n:list": (operand) =>
    !Value.$is("Param")(operand) && !(Value.$is("Call")(operand) && operand.fn === "l10n:list"),
  "l10n:relativeTime": (_, options) => relativeTimeFails(options),
};

/** Whether the reference fails to resolve a call, as far as can be told before run time. */
const fails = (fn: string, operand: Option.Option<Value>, options: Options): boolean => {
  if (fn === "string") return false;
  if (Option.isNone(operand)) return true;
  const literal = Value.$is("Literal")(operand.value)
    ? Option.some(operand.value.text)
    : Option.none();
  if (readsNumber(fn) && Option.exists(literal, (text) => !numberLiteral.test(text))) return true;
  if (isTemporal(fn) && Option.exists(literal, (text) => !dateTimeLiteral.test(text))) return true;
  return Option.exists(Record.get(failures, fn), (failed) => failed(operand.value, options));
};

/** What an expression in a message resolves to. */
export const resolve = (
  declarations: ReadonlyArray<DataModel.Declaration>,
  params: ReadonlyArray<string>,
  expression: DataModel.Expression,
): Value => {
  const scope: Scope = { declarations, params, seen: [] };
  return resolveWith(scope, expression, (name) => resolveVariable(scope, name));
};

/** What a selector variable resolves to. */
export const resolveSelector = (
  declarations: ReadonlyArray<DataModel.Declaration>,
  params: ReadonlyArray<string>,
  name: string,
): Value => resolveVariable({ declarations, params, seen: [] }, name);

/**
 * A parameter's type, from the functions its source reads it through: a
 * list for `:l10n:list`, an instant for date and time functions, an integer
 * when only integer functions read it, a number for others, and text
 * otherwise.
 */
export const paramType = (param: Ir.Param): ParamType => {
  const fns = param.functions;
  if (Array.contains(fns, "l10n:list")) return "list";
  if (Array.some(fns, isTemporal)) return "instant";
  const numbers = Array.filter(fns, readsNumber);
  if (Array.isReadonlyArrayEmpty(numbers)) return "text";
  return Array.every(numbers, (fn) => fn === "integer" || fn === "offset") ? "integer" : "number";
};

/** The direction a placeholder's value has, and whether `u:dir` isolates it. */
export interface Placement {
  readonly dir: "ltr" | "rtl" | "auto";
  readonly isolate: boolean;
}

/** Where a value's placeholder sits in bidi text. */
export const placement = (value: Value, locale: string): Placement => {
  if (Value.$is("Call")(value)) {
    const set = Option.filter(value.dir, (digits) => digits !== "inherit");
    if (Option.isSome(set)) {
      const setValue = set.value;
      return { dir: setValue === "ltr" || setValue === "rtl" ? setValue : "auto", isolate: true };
    }
    if (readsNumber(value.fn) || isTemporal(value.fn))
      return { dir: directionOf(locale), isolate: false };
    if (value.fn === "string") return { dir: "auto", isolate: false };
  }
  return { dir: "auto", isolate: false };
};

/** A raw parameter's direction: numbers format as `:number` in the locale. */
export const paramPlacement = (type: ParamType, locale: string): Placement =>
  type === "text" || type === "list"
    ? { dir: "auto", isolate: false }
    : { dir: directionOf(locale), isolate: false };

/** The formatting options a number's plural category depends on, through `:offset`. */
const displayOptions = (value: Value): Record.ReadonlyRecord<string, OptionValue> =>
  !Value.$is("Call")(value)
    ? {}
    : value.fn === "offset"
      ? Option.match(value.operand, { onNone: () => ({}), onSome: displayOptions })
      : value.options;

/**
 * Whether a selector's plural category depends on the digits its formatting
 * shows, which a platform's plural rules, given an integer, can't read; a
 * percentage rounds to the digits it selects by.
 */
export const selectsOnFractionDigits = (value: Value): boolean => {
  if (Value.$is("Call")(value) && value.fn === "percent") return true;
  const options = displayOptions(value);
  const minimum = options["minimumFractionDigits"];
  return (
    (minimum !== undefined &&
      (!OptionValue.$is("Literal")(minimum) || Number(minimum.value) > 0)) ||
    Record.has(options, "minimumSignificantDigits") ||
    Record.has(options, "maximumSignificantDigits")
  );
};
