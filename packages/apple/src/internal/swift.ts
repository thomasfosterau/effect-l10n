// Swift for the generated accessors: each value the reference would format
// becomes a call into the support enum, with its options resolved here, at
// build time, through `Intl` as the reference resolves them.
import { directionOf } from "@thomasfosterau/effect-l10n/messageformat/Formatter";
import * as Arr from "effect/Array";
import * as Data from "effect/Data";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as Struct from "effect/Struct";
import { Dispatch, type Resource, ResourceBody } from "./dispatch";
import * as ListPatterns from "./listPatterns";
import * as RelativeTime from "./relativeTime";
import { type Selector, World } from "./tree";
import { isNumeric, isTemporal, OptionValue, passedOn, type SwiftType, Value } from "./values";

/** A Swift string literal. */
export const swiftString = (text: string): string =>
  `"${Arr.join(
    Arr.map(Array.from(text), (c) => {
      if (c === "\\") return "\\\\";
      if (c === '"') return '\\"';
      if (c === "\n") return "\\n";
      if (c === "\r") return "\\r";
      if (c === "\t") return "\\t";
      const code = c.codePointAt(0) ?? 0;
      return code < 0x20 || (code >= 0x2066 && code <= 0x2069) || code === 0x7f
        ? `\\u{${code.toString(16)}}`
        : c;
    }),
    "",
  )}"`;

const keywords = Str.split(
  "Any Self Type actor as associatedtype await break case catch class continue default defer deinit do else enum extension fallthrough false fileprivate for func guard if import in init inout internal is let nil open operator precedencegroup private protocol public repeat rethrows return self some static struct subscript super switch throw throws true try typealias var where while",
  " ",
);

/** A Swift identifier for a name: `lowerCamelCase`, or `UpperCamelCase` for types. */
export const swiftIdentifier = (name: string, upper = false): string => {
  const words = Arr.filter(name.split(/[^\p{L}\p{N}]+/u), Str.isNonEmpty);
  const joined = Arr.join(
    Arr.map(words, (w, i) =>
      i === 0 && !upper
        ? `${w.charAt(0).toLowerCase()}${w.slice(1)}`
        : `${w.charAt(0).toUpperCase()}${w.slice(1)}`,
    ),
    "",
  );
  const safe = joined === "" ? "_" : /^\p{N}/u.test(joined) ? `_${joined}` : joined;
  return Arr.contains(keywords, safe) ? `\`${safe}\`` : safe;
};

/** What generated code needs to know about a message's parameters. */
export interface Scope {
  readonly types: R.ReadonlyRecord<string, SwiftType>;
  /** Swift names by parameter name. */
  readonly names: R.ReadonlyRecord<string, string>;
  /** The support enum's name. */
  readonly support: string;
  /** The locale the code is for. */
  readonly locale: string;
  /** Whether the code returns text or a `LocalizedStringResource`. */
  readonly returns: "text" | "resource";
  /** Whether a list isolates the items that run the other way. */
  readonly bidiIsolation: "default" | "none";
}

const nameOf = (scope: Scope, param: string): string =>
  scope.names[param] ?? swiftIdentifier(param);
const typeOf = (scope: Scope, param: string): SwiftType => scope.types[param] ?? "String";

const numberLiteral = (text: string): string => {
  const n = Number(text);
  return Number.isFinite(n) && text.trim() !== "" ? `Double(${String(n)})` : "Double.nan";
};

/** An option's value, when it is a literal. */
const literalOf = (
  options: R.ReadonlyRecord<string, OptionValue>,
  name: string,
): Option.Option<string> =>
  Option.flatMap(R.get(options, name), (option) =>
    OptionValue.$is("Literal")(option) ? Option.some(option.value) : Option.none(),
  );

/** An option's literal value, or `fallback`. */
const literalOr = (
  options: R.ReadonlyRecord<string, OptionValue>,
  name: string,
  fallback: string,
): string => Option.getOrElse(literalOf(options, name), () => fallback);

/** A value's number, before any function's rounding for display. */
const numberCode = (scope: Scope, value: Value): string =>
  Value.$match(value, {
    Literal: (v) => numberLiteral(v.text),
    Fallback: () => "Double.nan",
    Param: (v) =>
      Match.value(typeOf(scope, v.name)).pipe(
        Match.when("Double", () => nameOf(scope, v.name)),
        Match.when("Int", () => `Double(${nameOf(scope, v.name)})`),
        Match.when("Date", () => `(${nameOf(scope, v.name)}.timeIntervalSince1970 * 1000)`),
        Match.when("[String]", () => "Double.nan"),
        Match.orElse(() => `(Double(${nameOf(scope, v.name)}) ?? Double.nan)`),
      ),
    Call: (v) => {
      const operand = Option.match(v.operand, {
        onNone: () => "Double.nan",
        onSome: (o) => numberCode(scope, o),
      });
      if (v.fn === "integer") return `${operand}.rounded(.towardZero)`;
      if (v.fn === "offset") {
        const delta = (name: string) =>
          Option.getOrElse(Option.map(literalOf(v.options, name), Number), () => 0);
        return `(${operand} + ${String(delta("add") - delta("subtract"))})`;
      }
      return operand;
    },
  });

/**
 * A selector's number: what plural rules and exact keys compare. A
 * percentage is its value times 100, to the 15 digits the reference keeps.
 */
const selectionCode = (scope: Scope, value: Value): string =>
  Value.$is("Call")(value) && value.fn === "percent"
    ? `(Double(String(format: "%.15g", ${numberCode(scope, value)} * 100)) ?? Double.nan)`
    : numberCode(scope, value);

/** A value as `:string` reads it: its raw value as text. */
const stringCode = (scope: Scope, value: Value): string =>
  Value.$match(value, {
    Literal: (v) => swiftString(v.text),
    Fallback: () => '""',
    Param: (v) =>
      Match.value(typeOf(scope, v.name)).pipe(
        Match.when("String", () => nameOf(scope, v.name)),
        Match.when("Int", () => `String(${nameOf(scope, v.name)})`),
        Match.when("Double", () => `${scope.support}.plain(${nameOf(scope, v.name)})`),
        Match.when("[String]", () => '""'),
        Match.orElse(() => `${nameOf(scope, v.name)}.description`),
      ),
    Call: (v) =>
      v.fn === "string"
        ? Option.match(v.operand, { onNone: () => '""', onSome: (o) => stringCode(scope, o) })
        : isTemporal(v.fn)
          ? `${dateCode(scope, value)}.description`
          : `${scope.support}.plain(${numberCode(scope, value)})`,
  });

/** Swift for a value's date; `zone` is the argument naming the zone a literal without an offset is in. */
const dateCode = (scope: Scope, value: Value, zone = ""): string =>
  Value.$match(value, {
    Literal: (v) => `${scope.support}.date(literal: ${swiftString(v.text)}${zone})`,
    Fallback: () => "Date(timeIntervalSince1970: 0)",
    Param: (v) =>
      Match.value(typeOf(scope, v.name)).pipe(
        Match.when("Date", () => nameOf(scope, v.name)),
        Match.when(
          "String",
          () => `${scope.support}.date(literal: ${nameOf(scope, v.name)}${zone})`,
        ),
        Match.when("[String]", () => "Date(timeIntervalSince1970: 0)"),
        Match.orElse(() => `Date(timeIntervalSince1970: Double(${nameOf(scope, v.name)}) / 1000)`),
      ),
    Call: (v) =>
      Option.match(v.operand, {
        onNone: () => "Date(timeIntervalSince1970: 0)",
        onSome: (o) => dateCode(scope, o, zone),
      }),
  });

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
    Arr.some(["minimumSignificantDigits", "maximumSignificantDigits"], (n) => Option.isSome(int(n)))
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
  const common = R.getSomes({
    ...R.fromEntries(Arr.map(stringOptions, (name) => [name, lit(name)] as const)),
    ...R.fromEntries(Arr.map(digitOptions, (name) => [name, int(name)] as const)),
    useGrouping: Option.map(lit("useGrouping"), (g): string | boolean =>
      g === "never" ? false : g,
    ),
  });
  const integral =
    value.fn === "integer" ||
    (value.fn === "offset" &&
      Option.exists(value.operand, (o) => Value.$is("Call")(o) && o.fn === "integer"));
  const digits = int("fractionDigits");
  const specific = Match.value(value.fn).pipe(
    Match.when("percent", () => ({ style: "percent", ...percentDigits(int) })),
    Match.when("currency", () => ({
      style: "currency",
      currency: Option.getOrElse(lit("currency"), () => "XXX"),
      ...R.getSomes({
        currencyDisplay: Option.filter(lit("currencyDisplay"), (d) => d !== "never"),
        currencySign: lit("currencySign"),
      }),
      ...R.getSomes({ minimumFractionDigits: digits, maximumFractionDigits: digits }),
    })),
    Match.when("unit", () => ({
      style: "unit",
      unit: Option.getOrElse(lit("unit"), () => ""),
      ...R.getSomes({ unitDisplay: lit("unitDisplay") }),
    })),
    Match.orElse(() => (integral ? { maximumFractionDigits: 0 } : {})),
  );
  return decodeIntlOptions({ ...common, ...specific });
};

const roundingRules: R.ReadonlyRecord<string, string> = {
  ceil: ".up",
  floor: ".down",
  expand: ".awayFromZero",
  trunc: ".towardZero",
  halfExpand: ".toNearestOrAwayFromZero",
  halfEven: ".toNearestOrEven",
};

const presentations: R.ReadonlyRecord<string, string> = {
  symbol: ".standard",
  narrowSymbol: ".narrow",
  code: ".isoCode",
  name: ".fullName",
};

/** Swift's units for CLDR unit identifiers. */
const units: R.ReadonlyRecord<string, string> = {
  acre: "UnitArea.acres",
  byte: "UnitInformationStorage.bytes",
  celsius: "UnitTemperature.celsius",
  centimeter: "UnitLength.centimeters",
  degree: "UnitAngle.degrees",
  fahrenheit: "UnitTemperature.fahrenheit",
  foot: "UnitLength.feet",
  gigabyte: "UnitInformationStorage.gigabytes",
  gram: "UnitMass.grams",
  hectare: "UnitArea.hectares",
  hour: "UnitDuration.hours",
  inch: "UnitLength.inches",
  kilobyte: "UnitInformationStorage.kilobytes",
  kilogram: "UnitMass.kilograms",
  kilometer: "UnitLength.kilometers",
  "kilometer-per-hour": "UnitSpeed.kilometersPerHour",
  liter: "UnitVolume.liters",
  megabyte: "UnitInformationStorage.megabytes",
  meter: "UnitLength.meters",
  "meter-per-second": "UnitSpeed.metersPerSecond",
  mile: "UnitLength.miles",
  "mile-per-hour": "UnitSpeed.milesPerHour",
  milliliter: "UnitVolume.milliliters",
  millimeter: "UnitLength.millimeters",
  minute: "UnitDuration.minutes",
  ounce: "UnitMass.ounces",
  pound: "UnitMass.pounds",
  second: "UnitDuration.seconds",
  terabyte: "UnitInformationStorage.terabytes",
  yard: "UnitLength.yards",
};

const calendars: R.ReadonlyRecord<string, string> = {
  buddhist: ".buddhist",
  chinese: ".chinese",
  coptic: ".coptic",
  ethioaa: ".ethiopicAmeteAlem",
  ethiopic: ".ethiopicAmeteMihret",
  gregory: ".gregorian",
  hebrew: ".hebrew",
  indian: ".indian",
  islamic: ".islamic",
  "islamic-civil": ".islamicCivil",
  "islamic-tbla": ".islamicTabular",
  "islamic-umalqura": ".islamicUmmAlQura",
  iso8601: ".iso8601",
  japanese: ".japanese",
  persian: ".persian",
  roc: ".republicOfChina",
};

const resolvedOf = Option.liftThrowable((options: Intl.NumberFormatOptions) =>
  new Intl.NumberFormat("en", options).resolvedOptions(),
);

/** The resolved `Intl` options of a numeric call, if `Intl` accepts them. */
const resolvedFor = (value: Data.TaggedEnum.Value<Value, "Call">) =>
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

const pluralResolved = (selector: Selector) => resolvedOf(digitsOptionsOf(selector));

/** What a selector's plural rules can't read as the reference does. */
export const pluralProblems = (selector: Selector, value: Value): ReadonlyArray<string> => {
  const variables =
    Value.$is("Call")(value) &&
    Arr.some(R.values(value.options), (option) => OptionValue.$is("Variable")(option));
  return Option.match(pluralResolved(selector), {
    onNone: () => [`plural selection on $${selector.name} with these options`],
    onSome: (resolved) => [
      ...(variables
        ? [`plural selection on $${selector.name} with an option set by a variable`]
        : []),
      ...(resolved.roundingPriority === "auto" && resolved.trailingZeroDisplay === "auto"
        ? []
        : [`plural selection on $${selector.name} with roundingPriority or trailingZeroDisplay`]),
      ...(R.has(roundingRules, resolved.roundingMode ?? "halfExpand")
        ? []
        : [`plural selection on $${selector.name} with roundingMode ${resolved.roundingMode}`]),
    ],
  });
};

/** The Swift `NumberStyle` a selector's digits are shown with, for its plural rules. */
const pluralStyleCode = (selector: Selector): string =>
  Option.match(pluralResolved(selector), {
    onNone: () => ".init()",
    onSome: (resolved) => styleCode(resolved, true),
  });

/** The Swift `NumberStyle` for resolved `Intl` options. */
const styleCode = (resolved: Intl.ResolvedNumberFormatOptions, withFraction: boolean): string => {
  const significant = resolved.minimumSignificantDigits;
  const fraction = resolved.minimumFractionDigits;
  const maxFraction = resolved.maximumFractionDigits ?? 0;
  const increment = resolved.roundingIncrement ?? 1;
  const fields = [
    `integer: ${resolved.minimumIntegerDigits}`,
    significant === undefined
      ? withFraction && fraction !== undefined
        ? `fraction: ${fraction}...${maxFraction}`
        : undefined
      : `significant: ${significant}...${resolved.maximumSignificantDigits ?? significant}`,
    resolved.useGrouping === false ? "grouping: false" : undefined,
    Match.value(resolved.signDisplay).pipe(
      Match.when("always", () => "sign: .always"),
      Match.when("exceptZero", () => "sign: .exceptZero"),
      Match.when("never", () => "sign: .never"),
      Match.orElse(() => undefined),
    ),
    `rounding: ${roundingRules[resolved.roundingMode ?? "halfExpand"] ?? ".toNearestOrAwayFromZero"}`,
    increment === 1 ? undefined : `increment: ${String(increment * 10 ** -maxFraction)}`,
  ];
  return `.init(${Arr.join(
    Arr.filter(fields, (f): f is string => f !== undefined),
    ", ",
  )})`;
};

/** The skeleton for date fields (`year-month-day`) at a length. */
const fields = (set: string, size: string): string => {
  const names = set.split("-");
  const has = (n: string) => Arr.contains(names, n);
  return Arr.join(
    [
      has("year") ? "y" : "",
      has("month") ? (size === "short" ? "M" : size === "medium" ? "MMM" : "MMMM") : "",
      has("day") ? "d" : "",
      has("weekday") ? (size === "long" ? "EEEE" : "EEE") : "",
    ],
    "",
  );
};

const dateTemplate = (value: Data.TaggedEnum.Value<Value, "Call">): string => {
  const lit = (name: string, fallback = "") => literalOr(value.options, name, fallback);
  const hour12 = lit("hour12");
  const time = (precision: string) =>
    `${hour12 === "true" ? "h" : hour12 === "false" ? "H" : "j"}${precision === "hour" ? "" : "mm"}${precision === "second" ? "ss" : ""}`;
  const zone = Match.value(lit("timeZoneStyle")).pipe(
    Match.when("long", () => "zzzz"),
    Match.when("short", () => "z"),
    Match.orElse(() => ""),
  );
  return Match.value(value.fn).pipe(
    Match.when("date", () => fields(lit("fields", "year-month-day"), lit("length", "medium"))),
    Match.when("time", () => `${time(lit("precision", "minute"))}${zone}`),
    Match.orElse(
      () =>
        `${fields(lit("dateFields", "year-month-day"), lit("dateLength", "medium"))}${time(lit("timePrecision", "minute"))}${zone}`,
    ),
  );
};

type Call = Data.TaggedEnum.Value<Value, "Call">;

const isListParam = (scope: Scope, operand: Option.Option<Value>): boolean =>
  Option.exists(operand, (o) => Value.$is("Param")(o) && typeOf(scope, o.name) === "[String]");

/** A literal option's value if `schema` has it; `Intl`'s default otherwise, as the reference. */
const choice = <A extends string>(
  value: Call,
  name: string,
  schema: Schema.Codec<A>,
  fallback: A,
): A =>
  Option.getOrElse(
    Option.filter(literalOf(value.options, name), Schema.is(schema)),
    () => fallback,
  );

/** A list's strings: its parameter, through any call that passes it on. */
const itemsCode = (scope: Scope, value: Value): string =>
  Value.$match(value, {
    Literal: () => "[]",
    Fallback: () => "[]",
    Param: (v) => nameOf(scope, v.name),
    Call: (v) =>
      Option.match(v.operand, { onNone: () => "[]", onSome: (o) => itemsCode(scope, o) }),
  });

const listCode = (scope: Scope, value: Call): string => {
  const patterns = ListPatterns.listPatterns(
    scope.locale,
    choice(value, "type", ListPatterns.Type, "conjunction"),
    choice(value, "style", ListPatterns.Style, "long"),
  );
  const last = ([before, after]: ListPatterns.Last) =>
    `(${swiftString(before)}, ${swiftString(after)})`;
  const special = Arr.map(
    patterns.special,
    ({ matches, pair, end }) => `(${swiftString(matches)}, ${last(pair)}, ${last(end)})`,
  );
  const args = [
    itemsCode(scope, value),
    `pair: ${last(patterns.pair)}`,
    `start: ${swiftString(patterns.start)}`,
    `middle: ${swiftString(patterns.middle)}`,
    `end: ${last(patterns.end)}`,
    ...(Arr.isReadonlyArrayEmpty(special) ? [] : [`special: [${Arr.join(special, ", ")}]`]),
    ...(directionOf(scope.locale) === "rtl" ? ["rightToLeft: true"] : []),
    ...(scope.bidiIsolation === "none" ? ["isolating: false"] : []),
  ];
  return `${scope.support}.list(${Arr.join(args, ", ")})`;
};

const dictionary = (entries: ReadonlyArray<readonly [string, string]>): string =>
  Arr.isReadonlyArrayEmpty(entries)
    ? "[:]"
    : `[${Arr.join(
        Arr.map(entries, ([key, text]) => `${key}: ${swiftString(text)}`),
        ", ",
      )}]`;

const relativeTimeCode = (scope: Scope, value: Call): string => {
  const { past, future, named } = RelativeTime.relativeTime(
    scope.locale,
    choice(value, "unit", RelativeTime.Unit, "day"),
    choice(value, "style", RelativeTime.Style, "long"),
    choice(value, "numeric", Schema.Literals(["always", "auto"]), "always"),
  );
  const patterns = (each: RelativeTime.Patterns) =>
    dictionary(Arr.map(R.toEntries(each), ([key, text]) => [swiftString(key), text] as const));
  const names = dictionary(Arr.map(named, ([n, text]) => [String(n), text] as const));
  return `${scope.support}.relativeTime(${numberCode(scope, value)}, past: ${patterns(past)}, future: ${patterns(future)}, named: ${names}, __localization, __locale)`;
};

const temporalCode = (scope: Scope, v: Call): string => {
  const zone = v.options["timeZone"];
  const input = zone !== undefined && OptionValue.$is("Literal")(zone) && zone.value === "input";
  const zoneCode =
    zone === undefined
      ? "nil"
      : OptionValue.$is("Literal")(zone)
        ? swiftString(input ? "UTC" : zone.value)
        : stringCode(scope, zone.value);
  const calendar = calendars[literalOr(v.options, "calendar", "")];
  return `${scope.support}.date(${dateCode(scope, v, input ? ', in: TimeZone(identifier: "UTC")' : "")}, template: ${swiftString(dateTemplate(v))}, timeZone: ${zoneCode}, calendar: ${calendar ?? "nil"}, locale: __locale)`;
};

/** Swift that formats a value as the reference would, in `__locale`. */
const formatCode = (scope: Scope, value: Value): string =>
  Value.$match(value, {
    Literal: (v) => swiftString(v.text),
    Fallback: (v) => swiftString(`{${v.source}}`),
    Param: (v) =>
      Match.value(typeOf(scope, v.name)).pipe(
        Match.when("String", () => nameOf(scope, v.name)),
        Match.when("Date", () => `${nameOf(scope, v.name)}.description`),
        // Only `:l10n:list` formats a list.
        Match.when("[String]", () => swiftString(`{$${v.name}}`)),
        Match.orElse(
          () =>
            `${scope.support}.decimal(${numberCode(scope, v)}, ${Option.match(resolvedOf({}), {
              onNone: () => ".init()",
              onSome: (resolved) => styleCode(resolved, true),
            })}, __locale)`,
        ),
      ),
    Call: (v) => {
      if (v.fn === "l10n:list") return listCode(scope, v);
      if (isListParam(scope, v.operand)) return swiftString(`{${fallbackSourceOf(v)}}`);
      if (v.fn === "l10n:relativeTime") return relativeTimeCode(scope, v);
      if (v.fn === "string") return stringCode(scope, v);
      if (isTemporal(v.fn)) return temporalCode(scope, v);
      const number = numberCode(scope, v);
      const style = (fraction: boolean) =>
        Option.match(resolvedFor(v), {
          onNone: () => ".init()",
          onSome: (resolved) => styleCode(resolved, fraction),
        });
      return Match.value(v.fn).pipe(
        Match.when(
          "percent",
          () => `${scope.support}.percent(${number}, ${style(true)}, __locale)`,
        ),
        Match.when("currency", () => {
          const code = v.options["currency"];
          const codeSwift =
            code === undefined
              ? '"XXX"'
              : OptionValue.$is("Literal")(code)
                ? swiftString(code.value.toUpperCase())
                : `${stringCode(scope, code.value)}.uppercased()`;
          const explicit =
            OptionValue.$is("Literal")(code) ||
            Arr.some(
              ["fractionDigits", "minimumSignificantDigits", "maximumSignificantDigits"],
              (o) => R.has(v.options, o),
            );
          const display = literalOr(v.options, "currencyDisplay", "symbol");
          return `${scope.support}.currency(${number}, code: ${codeSwift}, presentation: ${
            presentations[display] ?? ".standard"
          }, hidden: ${display === "never"}, accounting: ${
            literalOr(v.options, "currencySign", "") === "accounting"
          }, ${style(explicit)}, __locale)`;
        }),
        Match.when("unit", () => {
          const width = Match.value(literalOr(v.options, "unitDisplay", "short")).pipe(
            Match.when("long", () => ".wide"),
            Match.when("narrow", () => ".narrow"),
            Match.orElse(() => ".abbreviated"),
          );
          const unit = units[literalOr(v.options, "unit", "")];
          return unit === undefined
            ? swiftString(`{${fallbackSourceOf(v)}}`)
            : `${scope.support}.measurement(${number}, ${unit}, width: ${width}, ${style(true)}, __locale)`;
        }),
        Match.orElse(() => `${scope.support}.decimal(${number}, ${style(true)}, __locale)`),
      );
    },
  });

const fallbackSourceOf = (value: Data.TaggedEnum.Value<Value, "Call">): string =>
  Option.match(value.operand, {
    onNone: () => `:${value.fn}`,
    onSome: (o) =>
      Value.$is("Param")(o)
        ? `$${o.name}`
        : Value.$is("Literal")(o)
          ? `|${o.text}|`
          : `:${value.fn}`,
  });

/** What a value uses that Apple's formatters can't do as the reference does. */
export const problemsOf = (value: Value): ReadonlyArray<string> => {
  if (!Value.$is("Call")(value)) return [];
  const nested = Option.match(value.operand, { onNone: () => [], onSome: problemsOf });
  const variables = Arr.flatMap(R.toEntries(value.options), ([name, option]) =>
    OptionValue.$is("Variable")(option) && !Arr.contains(["currency", "timeZone"], name)
      ? [`:${value.fn} option ${name} set by a variable`]
      : [],
  );
  const own: Array<string> = [];
  if (isNumeric(value.fn)) {
    Option.match(resolvedFor(value), {
      onNone: () => {
        own.push(`:${value.fn} with these options`);
      },
      onSome: (resolved) => {
        if (resolved.roundingPriority !== "auto") own.push(`:${value.fn} option roundingPriority`);
        if (resolved.trailingZeroDisplay !== "auto")
          own.push(`:${value.fn} option trailingZeroDisplay`);
        if (!R.has(roundingRules, resolved.roundingMode ?? "halfExpand")) {
          own.push(`:${value.fn} roundingMode ${resolved.roundingMode}`);
        }
        if (resolved.useGrouping === "always" || resolved.useGrouping === "min2") {
          own.push(`:${value.fn} useGrouping ${resolved.useGrouping}`);
        }
      },
    });
    if (value.fn === "unit" && !R.has(units, literalOr(value.options, "unit", ""))) {
      own.push(`:unit unit ${literalOr(value.options, "unit", "(none)")}`);
    }
  }
  if (
    value.fn !== "l10n:list" &&
    Option.exists(value.operand, (o) => Value.$is("Call")(o) && o.fn === "l10n:list")
  ) {
    own.push(`:${value.fn} of a list`);
  }
  if (isTemporal(value.fn)) {
    Option.map(
      Option.filter(literalOf(value.options, "calendar"), (c) => !R.has(calendars, c)),
      (calendar) => own.push(`:${value.fn} calendar ${calendar}`),
    );
  }
  return [...nested, ...variables, ...own];
};

/** Swift that returns a resource's text, or the resource, its values formatted first. */
const lookupCode = (scope: Scope, resource: Resource, counter: Option.Option<string>): string => {
  const args = Arr.map(resource.args, (a) => formatCode(scope, a.value));
  const all = [
    ...args,
    ...Arr.map(
      resource.counts === undefined
        ? Option.toArray(counter)
        : Arr.map(resource.counts, (value) => selectionCode(scope, value)),
      (c) => `${scope.support}.count(${c})`,
    ),
  ];
  if (scope.returns === "resource") {
    // The interpolated values fill in the format found for the key.
    const values = Arr.map(all, (code) => ` \\(${code})`);
    const key = swiftString(resource.key);
    return `return ${scope.support}.resource(${key}, ${key.slice(0, -1)}${Arr.join(values, "")}", __localization)`;
  }
  return `return ${scope.support}.string(${swiftString(resource.key)}, [${Arr.join(all, ", ")}], __localization)`;
};

/** Code indented by `by`, its blank lines left blank. */
export const indent = (code: string, by = "  "): string =>
  Arr.join(
    Arr.map(code.split("\n"), (line) => (line === "" ? line : `${by}${line}`)),
    "\n",
  );

/** Swift statements for a dispatch; every path returns. */
export const dispatchCode = (
  scope: Scope,
  dispatch: Dispatch,
  selectorValue: (selector: Selector) => Value,
  counters: { next: number },
  numbers: R.ReadonlyRecord<string, string> = {},
): string => {
  if (Dispatch.$is("Unit")(dispatch)) {
    const body = dispatch.resource.body;
    return lookupCode(
      scope,
      dispatch.resource,
      ResourceBody.$is("Plural")(body)
        ? Option.some(
            numbers[body.selector.name] ?? selectionCode(scope, selectorValue(body.selector)),
          )
        : Option.none(),
    );
  }
  const { selector, branches } = dispatch;
  const value = selectorValue(selector);
  const sub = (tree: Dispatch, extra: R.ReadonlyRecord<string, string> = {}) =>
    dispatchCode(scope, tree, selectorValue, counters, { ...numbers, ...extra });
  if (selector.how === "string") {
    const cases = Arr.map(branches, ({ world, tree }) =>
      World.$is("Equals")(world)
        ? `case ${swiftString(world.key)}:\n${indent(sub(tree))}`
        : `default:\n${indent(sub(tree))}`,
    );
    return `switch ${stringCode(scope, value)} {\n${Arr.join(cases, "\n")}\n}`;
  }
  const name = `__s${counters.next++}`;
  const declared = numbers[selector.name];
  const binding = declared === undefined ? `let ${name} = ${selectionCode(scope, value)}\n` : "";
  const ref = declared ?? name;
  const extra = { [selector.name]: ref };
  const equals = Arr.flatMap(branches, ({ world, tree }) =>
    World.$is("Equals")(world) ? [{ key: world.key, tree }] : [],
  );
  const others = Arr.filter(branches, (b) => !World.$is("Equals")(b.world));
  const plural = selector.how === "cardinal" || selector.how === "ordinal";
  // Keys of a selector with digit options match the digits it shows, as text.
  const textual = plural && selector.digits && Arr.isReadonlyArrayNonEmpty(equals);
  const digitsName = textual ? `__d${counters.next++}` : "";
  const digits = textual
    ? digitsName
    : `${scope.support}.digits(${ref}, ${pluralStyleCode(selector)})`;
  const digitsBinding = textual
    ? `let ${digitsName} = ${scope.support}.digits(${ref}, ${pluralStyleCode(selector)})\n`
    : "";
  const categories = Arr.flatMap(others, ({ world, tree }) =>
    World.$is("Category")(world) ? [{ category: world.category, tree }] : [],
  );
  const rest =
    plural && categories.length > 1
      ? `switch ${scope.support}.category(${digits}, ordinal: ${selector.how === "ordinal"}, __localization) {\n${Arr.join(
          Arr.map(categories, ({ category, tree }) =>
            category === "other"
              ? `default:\n${indent(sub(tree, extra))}`
              : `case ${swiftString(category)}:\n${indent(sub(tree, extra))}`,
          ),
          "\n",
        )}\n}`
      : Option.match(Arr.last(others), {
          onNone: () => 'return ""',
          onSome: (b) => sub(b.tree, extra),
        });
  const chain = Arr.reduceRight(
    equals,
    rest,
    (acc, { key, tree }) =>
      `if ${textual ? `${digitsName} == ${swiftString(key)}` : `${ref} == ${numberLiteral(key)}`} {\n${indent(
        sub(tree, extra),
      )}\n} else {\n${indent(acc)}\n}`,
  );
  return `${binding}${digitsBinding}${chain}`;
};
