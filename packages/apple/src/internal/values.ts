// What a message's expressions resolve to, statically: literals, parameters
// and function calls with their effective options, as the reference
// formatter would resolve them. The Swift generator and the tests' Apple
// simulator both read this model.
import type * as Ir from "@thomasfosterau/effect-l10n/compiler/Ir";
import type * as DataModel from "@thomasfosterau/effect-l10n/messageformat/DataModel";
import { directionOf, fallbackOf } from "@thomasfosterau/effect-l10n/messageformat/Formatter";
import * as Arr from "effect/Array";
import * as Data from "effect/Data";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import * as Schema from "effect/Schema";
import { Unit as RelativeTimeUnit } from "./relativeTime";

/** A Swift parameter type. */
export type SwiftType = "String" | "Int" | "Double" | "Date" | "[String]";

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
    readonly options: R.ReadonlyRecord<string, OptionValue>;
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
const functions: R.ReadonlyRecord<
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
    options: Arr.filter(
      numberOptions,
      (o) => o !== "minimumIntegerDigits" && o !== "roundingIncrement",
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
      ...Arr.filter(numberOptions, (o) => o !== "trailingZeroDisplay"),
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
export const formats = (fn: string): boolean => R.has(functions, fn);

const numeric = ["number", "integer", "offset", "percent", "currency", "unit"];
const temporal = ["datetime", "date", "time"];

/** Whether a function formats numbers or dates and times. */
export const isNumeric = (fn: string): boolean => Arr.contains(numeric, fn);
export const isTemporal = (fn: string): boolean => Arr.contains(temporal, fn);

/** Whether a function's operand is a number, though its result may not select. */
const readsNumber = (fn: string): boolean => isNumeric(fn) || fn === "l10n:relativeTime";

/** The options a call passes on to a function that takes it as its operand. */
export const passedOn = (value: Value): R.ReadonlyRecord<string, OptionValue> => {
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
  Arr.contains(scope.params, name) ? Value.Param({ name }) : Value.Fallback({ source: `$${name}` });

const resolveVariable = (scope: Scope, name: string): Value => {
  const nfc = name.normalize("NFC");
  if (Arr.contains(scope.seen, nfc)) return Value.Fallback({ source: `$${name}` });
  const inner: Scope = { ...scope, seen: [...scope.seen, nfc] };
  return Option.match(
    Arr.findFirst(scope.declarations, (d) => d.name.normalize("NFC") === nfc),
    {
      onNone: (): Value => paramOrFallback(scope, nfc),
      onSome: (d): Value => {
        const resolved =
          d.type === "input"
            ? resolveWith(inner, d.value, (other) =>
                other.normalize("NFC") === nfc
                  ? paramOrFallback(scope, nfc)
                  : resolveVariable(inner, other),
              )
            : resolveWith(inner, d.value, (other) => resolveVariable(inner, other));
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
  const spec = R.get(functions, fn.name);
  if (
    Option.isNone(spec) ||
    Option.exists(operand, (o) => Value.$is("Fallback")(o) && fn.name !== "string")
  ) {
    return Value.Fallback({ source: fallbackOf(expression) });
  }
  const inherit = spec.value.inherit ?? spec.value.options;
  const inherited = Option.match(operand, {
    onNone: () => ({}),
    onSome: (o) => R.filter(passedOn(o), (_, name) => Arr.contains(inherit, name)),
  });
  const explicit = R.map(
    R.filter(fn.options, (_, name) => !isUOption(name) && Arr.contains(spec.value.options, name)),
    (option): OptionValue =>
      option.type === "literal"
        ? OptionValue.Literal({ value: option.value })
        : OptionValue.Variable({ value: variable(option.name) }),
  );
  const dir = Option.flatMap(Option.fromUndefinedOr(fn.options["u:dir"]), (o) =>
    o.type === "literal" ? Option.some(o.value) : Option.none(),
  );
  // `select` is literal-only: a value can't pass it on, and selecting then fails.
  const rejected = R.has(inherited, "select") && !R.has(explicit, "select");
  const options = R.remove({ ...inherited, ...explicit }, rejected ? "select" : "");
  return fails(fn.name, operand, options)
    ? Value.Fallback({ source: fallbackOf(expression) })
    : Value.Call({ fn: fn.name, operand, options, dir, selects: !rejected });
};

const numberLiteral = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][-+]?\d+)?$/;
const dateTimeLiteral =
  /^(?!0000)\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))?)?$/;

type Options = R.ReadonlyRecord<string, OptionValue>;

const offsetFails = (options: Options): boolean => {
  const deltas = Arr.filter(["add", "subtract"], (name) => R.has(options, name));
  return (
    deltas.length !== 1 ||
    Arr.some(deltas, (name) => {
      const o = options[name];
      return !OptionValue.$is("Literal")(o) || !/^(?:0|[1-9]\d?)$/.test(o.value);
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
const failures: R.ReadonlyRecord<string, (operand: Value, options: Options) => boolean> = {
  offset: (_, options) => offsetFails(options),
  currency: (_, options) => !R.has(options, "currency"),
  unit: (_, options) => !R.has(options, "unit") || R.has(options, "usage"),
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
  return Option.exists(R.get(failures, fn), (failed) => failed(operand.value, options));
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
 * A parameter's Swift type, from the functions its source reads it through:
 * an array of strings for `:l10n:list`, dates for date and time functions, `Int` when only integer functions read
 * it, `Double` for other numbers, and `String` otherwise.
 */
export const swiftType = (param: Ir.Param): SwiftType => {
  const fns = param.functions;
  if (Arr.contains(fns, "l10n:list")) return "[String]";
  if (Arr.some(fns, isTemporal)) return "Date";
  const numbers = Arr.filter(fns, readsNumber);
  if (Arr.isReadonlyArrayEmpty(numbers)) return "String";
  return Arr.every(numbers, (fn) => fn === "integer" || fn === "offset") ? "Int" : "Double";
};

/** The direction a placeholder's value has, and whether `u:dir` isolates it. */
export interface Placement {
  readonly dir: "ltr" | "rtl" | "auto";
  readonly isolate: boolean;
}

/** Where a value's placeholder sits in bidi text. */
export const placement = (value: Value, locale: string): Placement => {
  if (Value.$is("Call")(value)) {
    const set = Option.filter(value.dir, (d) => d !== "inherit");
    if (Option.isSome(set)) {
      const d = set.value;
      return { dir: d === "ltr" || d === "rtl" ? d : "auto", isolate: true };
    }
    if (readsNumber(value.fn) || isTemporal(value.fn))
      return { dir: directionOf(locale), isolate: false };
    if (value.fn === "string") return { dir: "auto", isolate: false };
  }
  return { dir: "auto", isolate: false };
};

/** A raw parameter's direction: numbers format as `:number` in the locale. */
export const paramPlacement = (type: SwiftType, locale: string): Placement =>
  type === "String" || type === "[String]"
    ? { dir: "auto", isolate: false }
    : { dir: directionOf(locale), isolate: false };

/** The formatting options a number's plural category depends on, through `:offset`. */
const displayOptions = (value: Value): R.ReadonlyRecord<string, OptionValue> =>
  !Value.$is("Call")(value)
    ? {}
    : value.fn === "offset"
      ? Option.match(value.operand, { onNone: () => ({}), onSome: displayOptions })
      : value.options;

/**
 * Whether a selector's plural category depends on the digits its
 * formatting shows: Apple's plural rules read an integer count, and a
 * percentage rounds to the digits it selects by.
 */
export const selectsOnFractionDigits = (value: Value): boolean => {
  if (Value.$is("Call")(value) && value.fn === "percent") return true;
  const options = displayOptions(value);
  const minimum = options["minimumFractionDigits"];
  return (
    (minimum !== undefined &&
      (!OptionValue.$is("Literal")(minimum) || Number(minimum.value) > 0)) ||
    R.has(options, "minimumSignificantDigits") ||
    R.has(options, "maximumSignificantDigits")
  );
};
