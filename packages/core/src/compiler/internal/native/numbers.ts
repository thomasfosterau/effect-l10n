// A numeric call's options as the reference passes them to `Intl`, resolved
// when the accessor is generated.
import * as Array from "effect/Array";
import type * as Data from "effect/Data";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import type { Selector } from "./tree";
import { isNumeric, OptionValue, passedOn, Value } from "./values";

/** An option's value, when it is a literal. */
export const literalOf = (
  options: Record.ReadonlyRecord<string, OptionValue>,
  name: string,
): Option.Option<string> =>
  Option.flatMap(Record.get(options, name), (option) =>
    OptionValue.$is("Literal")(option) ? Option.some(option.value) : Option.none(),
  );

/** An option's literal value, or `fallback`. */
export const literalOr = (
  options: Record.ReadonlyRecord<string, OptionValue>,
  name: string,
  fallback: string,
): string => Option.getOrElse(literalOf(options, name), () => fallback);

/** The `Intl.NumberFormat` options a call can set, as `Intl` types them. */
const IntlNumberOptions = Schema.Struct({
  style: Schema.optionalKey(Schema.Literals(["decimal", "percent", "currency", "unit"])),
  signDisplay: Schema.optionalKey(
    Schema.Literals(["auto", "never", "always", "exceptZero", "negative"]),
  ),
  trailingZeroDisplay: Schema.optionalKey(Schema.Literals(["auto", "stripIfInteger"])),
  roundingPriority: Schema.optionalKey(Schema.Literals(["auto", "morePrecision", "lessPrecision"])),
  roundingMode: Schema.optionalKey(
    Schema.Literals([
      "ceil",
      "floor",
      "expand",
      "trunc",
      "halfCeil",
      "halfFloor",
      "halfExpand",
      "halfTrunc",
      "halfEven",
    ]),
  ),
  useGrouping: Schema.optionalKey(
    Schema.Union([Schema.Boolean, Schema.Literals(["always", "auto", "min2"])]),
  ),
  minimumIntegerDigits: Schema.optionalKey(Schema.Finite),
  minimumFractionDigits: Schema.optionalKey(Schema.Finite),
  maximumFractionDigits: Schema.optionalKey(Schema.Finite),
  minimumSignificantDigits: Schema.optionalKey(Schema.Finite),
  maximumSignificantDigits: Schema.optionalKey(Schema.Finite),
  roundingIncrement: Schema.optionalKey(
    Schema.Literals([1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000]),
  ),
  currency: Schema.optionalKey(Schema.String),
  currencyDisplay: Schema.optionalKey(Schema.Literals(["symbol", "narrowSymbol", "code", "name"])),
  currencySign: Schema.optionalKey(Schema.Literals(["standard", "accounting"])),
  unit: Schema.optionalKey(Schema.String),
  unitDisplay: Schema.optionalKey(Schema.Literals(["short", "long", "narrow"])),
});

const decodeIntlOptions = Schema.decodeUnknownOption(IntlNumberOptions);

const stringOptions = ["signDisplay", "trailingZeroDisplay", "roundingPriority", "roundingMode"];

const digitOptions = [
  "minimumIntegerDigits",
  "minimumFractionDigits",
  "maximumFractionDigits",
  "minimumSignificantDigits",
  "maximumSignificantDigits",
  "roundingIncrement",
];

/** The fraction digits a percentage shows: none, unless its options say. */
const percentDigits = (int: (name: string) => Option.Option<number>) => {
  if (
    Array.some(["minimumSignificantDigits", "maximumSignificantDigits"], (name) =>
      Option.isSome(int(name)),
    )
  ) {
    return {};
  }
  const minimum = Option.getOrElse(int("minimumFractionDigits"), () => 0);
  return {
    minimumFractionDigits: minimum,
    maximumFractionDigits: Option.getOrElse(int("maximumFractionDigits"), () => minimum),
  };
};

/**
 * The `Intl.NumberFormat` options the reference uses for a numeric call;
 * none when `Intl` would reject them.
 */
const intlOptions = (value: Data.TaggedEnum.Value<Value, "Call">) => {
  const own = value.fn === "offset" ? passedOn(value) : value.options;
  const lit = (name: string) => literalOf(own, name);
  const int = (name: string) => Option.map(lit(name), Number);
  const common = Record.getSomes({
    ...Record.fromEntries(Array.map(stringOptions, (name) => [name, lit(name)] as const)),
    ...Record.fromEntries(Array.map(digitOptions, (name) => [name, int(name)] as const)),
    useGrouping: Option.map(lit("useGrouping"), (text): string | boolean =>
      text === "never" ? false : text,
    ),
  });
  const integral =
    value.fn === "integer" ||
    (value.fn === "offset" &&
      Option.exists(
        value.operand,
        (options) => Value.$is("Call")(options) && options.fn === "integer",
      ));
  const digits = int("fractionDigits");
  const specific = Match.value(value.fn).pipe(
    Match.when("percent", () => ({ style: "percent", ...percentDigits(int) })),
    Match.when("currency", () => ({
      style: "currency",
      currency: Option.getOrElse(lit("currency"), () => "XXX"),
      ...Record.getSomes({
        currencyDisplay: Option.filter(lit("currencyDisplay"), (text) => text !== "never"),
        currencySign: lit("currencySign"),
      }),
      ...Record.getSomes({ minimumFractionDigits: digits, maximumFractionDigits: digits }),
    })),
    Match.when("unit", () => ({
      style: "unit",
      unit: Option.getOrElse(lit("unit"), () => ""),
      ...Record.getSomes({ unitDisplay: lit("unitDisplay") }),
    })),
    Match.orElse(() => (integral ? { maximumFractionDigits: 0 } : {})),
  );
  return decodeIntlOptions({ ...common, ...specific });
};

/** `Intl`'s resolved number options, if it accepts them. */
export const resolvedOf = Option.liftThrowable((options: Intl.NumberFormatOptions) =>
  new Intl.NumberFormat("en", options).resolvedOptions(),
);

/** The resolved `Intl` options of a numeric call, if `Intl` accepts them. */
export const resolvedFor = (value: Data.TaggedEnum.Value<Value, "Call">) =>
  Option.flatMap(intlOptions(value), resolvedOf);

/**
 * The `Intl` number options a selector's plural rules read, as the
 * reference passes them.
 */
export const numberOptionsOf = (value: Value): Intl.NumberFormatOptions =>
  Value.$is("Call")(value) && isNumeric(value.fn)
    ? Option.getOrElse(intlOptions(value), () => ({}))
    : {};

/**
 * The options a selector's digits are shown with for its plural rules and
 * exact keys: `Intl.PluralRules` ignores the style, so its digits default
 * as a decimal's do.
 */
export const digitsOptionsOf = (selector: Selector): Intl.NumberFormatOptions => ({
  ...Struct.omit(selector.options, [
    "style",
    "currency",
    "currencyDisplay",
    "currencySign",
    "unit",
    "unitDisplay",
  ]),
  useGrouping: false,
  signDisplay: "auto",
});

/** The resolved options a selector's digits are shown with. */
export const pluralResolved = (selector: Selector) => resolvedOf(digitsOptionsOf(selector));
