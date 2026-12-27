// Kotlin for the generated accessors: each value the reference would format
// becomes a call into the support object, with its options resolved here, at
// build time, through `Intl` as the reference resolves them.
import { directionOf } from "@thomasfosterau/effect-l10n/messageformat/Formatter";
import * as Arr from "effect/Array";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import * as Str from "effect/String";
import {
  type Call,
  camelCase,
  dateSkeleton,
  Dispatch,
  fallbackSourceOf,
  hasKnownDigits,
  isTemporal,
  type ListPatterns,
  listPatternsOf,
  literalOr,
  offsetOf,
  OptionValue,
  type ParamType,
  pluralResolved,
  type RelativeTime,
  relativeTimeOf,
  resolvedFor,
  resolvedOf,
  type Resource,
  ResourceBody,
  type Selector,
  splitBranches,
  Value,
  World,
} from "@thomasfosterau/effect-l10n/compiler/internal/native";

/** Code indented by `depth` levels, its blank lines left blank. */
export const indent = (code: string, depth = 1): string =>
  Arr.join(
    Arr.map(code.split("\n"), (line) => (line === "" ? line : `${"    ".repeat(depth)}${line}`)),
    "\n",
  );

const stringEscapes: R.ReadonlyRecord<string, string> = {
  "\\": "\\\\",
  '"': '\\"',
  $: "\\$",
  "\n": "\\n",
  "\r": "\\r",
  "\t": "\\t",
};

/** A Kotlin string literal. */
export const kotlinString = (text: string): string =>
  `"${text.replaceAll(/[\\"$]|[\p{Cc}\p{Cf}]|[^\S ]/gu, (c) =>
    Option.getOrElse(R.get(stringEscapes, c), () =>
      c.length === 1 && c !== "\u200D"
        ? `\\u${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}`
        : c,
    ),
  )}"`;

/** Kotlin's hard keywords, which no name can be without backticks. */
const keywords = Str.split(
  "as break class continue do else false for fun if in interface is null object package return super this throw true try typealias typeof val var when while",
  " ",
);

/** A Kotlin identifier for a name: `lowerCamelCase`, or `UpperCamelCase` for types. */
export const kotlinIdentifier = (name: string, upper = false): string => {
  const joined = camelCase(name, upper);
  const safe = joined === "" ? "`_`" : /^\p{N}/u.test(joined) ? `_${joined}` : joined;
  return Arr.contains(keywords, safe) ? `\`${safe}\`` : safe;
};

/** Each parameter type in Kotlin. */
export const kotlinTypes = {
  text: "String",
  integer: "Int",
  number: "Double",
  instant: "Instant",
  list: "List<String>",
} satisfies R.ReadonlyRecord<ParamType, string>;

/** What generated code needs to know about a message's parameters. */
export interface Scope {
  readonly types: R.ReadonlyRecord<string, ParamType>;
  /** Kotlin names by parameter name. */
  readonly names: R.ReadonlyRecord<string, string>;
  /** The support object's name. */
  readonly support: string;
  /** The locale the code is for. */
  readonly locale: string;
  /** The Kotlin expression for a resource: `R.string.greeting`. */
  readonly resourceId: (key: string) => string;
  /** Whether a key is a `<plurals>`. */
  readonly isPlural: (key: string) => boolean;
  /** Whether a list isolates the items that run the other way. */
  readonly bidiIsolation: "default" | "none";
}

/** The generated code's name for the localization the resources are in. */
export const localizationName = "_l";

const nameOf = (scope: Scope, param: string): string =>
  scope.names[param] ?? kotlinIdentifier(param);
const typeOf = (scope: Scope, param: string): ParamType => scope.types[param] ?? "text";

const doubleLiteral = (n: number): string => {
  const text = String(n);
  return /^-?\d+$/.test(text) ? `${text}.0` : text.replace("e+", "e");
};

const numberLiteral = (text: string): string => {
  const n = Number(text);
  return Number.isFinite(n) && text.trim() !== "" ? doubleLiteral(n) : "Double.NaN";
};

/** A value's number, before any function's rounding for display. */
const numberCode = (scope: Scope, value: Value): string =>
  Value.$match(value, {
    Literal: (v) => numberLiteral(v.text),
    Fallback: () => "Double.NaN",
    Param: (v) =>
      Match.value(typeOf(scope, v.name)).pipe(
        Match.when("number", () => nameOf(scope, v.name)),
        Match.when("integer", () => `${nameOf(scope, v.name)}.toDouble()`),
        Match.when("instant", () => `${nameOf(scope, v.name)}.toEpochMilli().toDouble()`),
        Match.when("list", () => "Double.NaN"),
        Match.orElse(() => `(${nameOf(scope, v.name)}.toDoubleOrNull() ?: Double.NaN)`),
      ),
    Call: (v) => {
      const operand = Option.match(v.operand, {
        onNone: () => "Double.NaN",
        onSome: (o) => numberCode(scope, o),
      });
      if (v.fn === "integer") {
        // An `Int` has no fraction to lose.
        const whole = Option.exists(
          v.operand,
          (o) => Value.$is("Param")(o) && typeOf(scope, o.name) === "integer",
        );
        return whole ? operand : `${scope.support}.truncate(${operand})`;
      }
      if (v.fn === "offset") return `(${operand} + ${doubleLiteral(offsetOf(v))})`;
      return operand;
    },
  });

/**
 * A selector's number: what plural rules and exact keys compare. A
 * percentage is its value times 100, to the 15 digits the reference keeps.
 */
const selectionCode = (scope: Scope, value: Value): string =>
  Value.$is("Call")(value) && value.fn === "percent"
    ? `${scope.support}.percentage(${numberCode(scope, value)})`
    : numberCode(scope, value);

/** A value as `:string` reads it: its raw value as text. */
const stringCode = (scope: Scope, value: Value): string =>
  Value.$match(value, {
    Literal: (v) => kotlinString(v.text),
    Fallback: () => '""',
    Param: (v) =>
      Match.value(typeOf(scope, v.name)).pipe(
        Match.when("text", () => nameOf(scope, v.name)),
        Match.when("number", () => `${scope.support}.plain(${nameOf(scope, v.name)})`),
        Match.when("list", () => '""'),
        Match.orElse(() => `${nameOf(scope, v.name)}.toString()`),
      ),
    Call: (v) =>
      v.fn === "string"
        ? Option.match(v.operand, { onNone: () => '""', onSome: (o) => stringCode(scope, o) })
        : isTemporal(v.fn)
          ? `${instantCode(scope, value, "null")}.toString()`
          : `${scope.support}.plain(${numberCode(scope, value)})`,
  });

/** Kotlin for a value's instant; `zone` is the one a literal without an offset is in. */
const instantCode = (scope: Scope, value: Value, zone: string): string =>
  Value.$match(value, {
    Literal: (v) => `${scope.support}.instant(${kotlinString(v.text)}, ${zone})`,
    Fallback: () => `${scope.support}.instant("", ${zone})`,
    Param: (v) =>
      Match.value(typeOf(scope, v.name)).pipe(
        Match.when("instant", () => nameOf(scope, v.name)),
        Match.when("text", () => `${scope.support}.instant(${nameOf(scope, v.name)}, ${zone})`),
        Match.when("list", () => `${scope.support}.instant("", ${zone})`),
        Match.orElse(() => `${scope.support}.instant(${numberCode(scope, v)})`),
      ),
    Call: (v) =>
      Option.match(v.operand, {
        onNone: () => `${scope.support}.instant("", ${zone})`,
        onSome: (o) => instantCode(scope, o, zone),
      }),
  });

/** Java's rounding modes for `Intl`'s. */
export const roundingModes: R.ReadonlyRecord<string, string> = {
  ceil: "CEILING",
  floor: "FLOOR",
  expand: "UP",
  trunc: "DOWN",
  halfExpand: "HALF_UP",
  halfTrunc: "HALF_DOWN",
  halfEven: "HALF_EVEN",
};

/** ICU's units for CLDR unit identifiers, of those Android has had since API 24. */
export const units: ReadonlyArray<string> = [
  "acre",
  "bit",
  "byte",
  "celsius",
  "centimeter",
  "day",
  "degree",
  "fahrenheit",
  "foot",
  "gallon",
  "gigabit",
  "gigabyte",
  "gram",
  "hectare",
  "hour",
  "inch",
  "kilobit",
  "kilobyte",
  "kilogram",
  "kilometer",
  "kilometer-per-hour",
  "liter",
  "megabit",
  "megabyte",
  "meter",
  "meter-per-second",
  "microsecond",
  "mile",
  "mile-per-gallon",
  "mile-per-hour",
  "milliliter",
  "millimeter",
  "millisecond",
  "minute",
  "month",
  "nanosecond",
  "ounce",
  "pound",
  "second",
  "stone",
  "terabit",
  "terabyte",
  "week",
  "yard",
  "year",
];

/** The CLDR calendars Android's ICU has. */
export const calendars: ReadonlyArray<string> = [
  "buddhist",
  "chinese",
  "coptic",
  "dangi",
  "ethioaa",
  "ethiopic",
  "gregory",
  "hebrew",
  "indian",
  "islamic",
  "islamic-civil",
  "islamic-tbla",
  "islamic-umalqura",
  "iso8601",
  "japanese",
  "persian",
  "roc",
];

const signs: R.ReadonlyRecord<string, string> = {
  always: "ALWAYS",
  exceptZero: "EXCEPT_ZERO",
  never: "NEVER",
};

/** The Kotlin `NumberStyle` for resolved `Intl` options. */
const styleCode = (
  scope: Scope,
  resolved: Option.Option<Intl.ResolvedNumberFormatOptions>,
  withFraction = true,
): string => {
  const fields = Option.match(resolved, {
    onNone: () => [],
    onSome: (o) => {
      const least = o.minimumSignificantDigits;
      const maxFraction = o.maximumFractionDigits ?? 0;
      const increment = o.roundingIncrement ?? 1;
      const mode = o.roundingMode ?? "halfExpand";
      return Arr.getSomes([
        o.minimumIntegerDigits === 1
          ? Option.none()
          : Option.some(`integer = ${o.minimumIntegerDigits}`),
        least === undefined
          ? withFraction && o.minimumFractionDigits !== undefined
            ? Option.some(`fraction = ${o.minimumFractionDigits}..${maxFraction}`)
            : Option.none()
          : Option.some(`significant = ${least}..${o.maximumSignificantDigits ?? least}`),
        o.useGrouping === false ? Option.some("grouping = false") : Option.none(),
        Option.map(
          R.get(signs, o.signDisplay ?? "auto"),
          (sign) => `sign = ${scope.support}.Sign.${sign}`,
        ),
        mode === "halfExpand"
          ? Option.none()
          : Option.some(`rounding = RoundingMode.${roundingModes[mode] ?? "HALF_UP"}`),
        increment === 1
          ? Option.none()
          : Option.some(
              `increment = BigDecimal("${(increment * 10 ** -maxFraction).toFixed(maxFraction)}")`,
            ),
      ]);
    },
  });
  return `${scope.support}.NumberStyle(${Arr.join(fields, ", ")})`;
};

const isListParam = (scope: Scope, operand: Option.Option<Value>): boolean =>
  Option.exists(operand, (o) => Value.$is("Param")(o) && typeOf(scope, o.name) === "list");

/** A list's strings: its parameter, through any call that passes it on. */
const itemsCode = (scope: Scope, value: Value): string =>
  Value.$match(value, {
    Literal: () => "emptyList()",
    Fallback: () => "emptyList()",
    Param: (v) => nameOf(scope, v.name),
    Call: (v) =>
      Option.match(v.operand, { onNone: () => "emptyList()", onSome: (o) => itemsCode(scope, o) }),
  });

const callCode = (name: string, args: ReadonlyArray<string>): string =>
  `${name}(${Arr.join(args, ", ")})`;

const listCode = (scope: Scope, value: Call): string => {
  const patterns = listPatternsOf(value, scope.locale);
  const ending = ({ pair, end }: ListPatterns.Ending) => [
    `pair = ${kotlinString(pair[0])} to ${kotlinString(pair[1])}`,
    `end = ${kotlinString(end[0])} to ${kotlinString(end[1])}`,
  ];
  const special = Arr.map(patterns.special, (each) =>
    callCode(`${scope.support}.Ending`, [`Regex(${kotlinString(each.matches)})`, ...ending(each)]),
  );
  return callCode(`${scope.support}.list`, [
    itemsCode(scope, value),
    ...ending(patterns),
    `start = ${kotlinString(patterns.start)}`,
    `middle = ${kotlinString(patterns.middle)}`,
    ...(Arr.isReadonlyArrayEmpty(special) ? [] : [`special = ${callCode("listOf", special)}`]),
    ...(directionOf(scope.locale) === "rtl" ? ["rightToLeft = true"] : []),
    ...(scope.bidiIsolation === "none" ? ["isolating = false"] : []),
  ]);
};

const mapCode = (entries: ReadonlyArray<readonly [string, string]>): string =>
  Arr.isReadonlyArrayEmpty(entries)
    ? "emptyMap()"
    : callCode(
        "mapOf",
        Arr.map(entries, ([key, text]) => `${key} to ${kotlinString(text)}`),
      );

const relativeTimeCode = (scope: Scope, value: Call): string => {
  const { past, future, named } = relativeTimeOf(value, scope.locale);
  const patterns = (each: RelativeTime.Patterns) =>
    mapCode(Arr.map(R.toEntries(each), ([key, text]) => [kotlinString(key), text] as const));
  return callCode(`${scope.support}.relativeTime`, [
    numberCode(scope, value),
    `past = ${patterns(past)}`,
    `future = ${patterns(future)}`,
    `named = ${mapCode(Arr.map(named, ([n, text]) => [doubleLiteral(n), text] as const))}`,
    `localization = ${localizationName}`,
  ]);
};

const literalOffset = /T.*?(Z|[+-]\d\d:\d\d)$/;

/** The zone a date's literal names, or UTC. */
const inputZone = (value: Value): string =>
  Value.$match(value, {
    Literal: ({ text }) => {
      const offset = literalOffset.exec(text)?.[1];
      return offset === undefined || offset === "Z" ? "UTC" : offset;
    },
    Param: () => "UTC",
    Fallback: () => "UTC",
    Call: ({ operand }) => Option.match(operand, { onNone: () => "UTC", onSome: inputZone }),
  });

const temporalCode = (scope: Scope, v: Call): string => {
  const zone = v.options["timeZone"];
  const input = OptionValue.$is("Literal")(zone) && zone.value === "input";
  const zoneCode =
    zone === undefined
      ? "null"
      : OptionValue.$is("Literal")(zone)
        ? kotlinString(input ? inputZone(v) : zone.value)
        : stringCode(scope, zone.value);
  const calendar = literalOr(v.options, "calendar", "");
  return callCode(`${scope.support}.date`, [
    instantCode(scope, v, input ? '"UTC"' : "null"),
    kotlinString(dateSkeleton(v)),
    `zone = ${zoneCode}`,
    ...(calendar === "" ? [] : [`calendar = ${kotlinString(calendar)}`]),
    `localization = ${localizationName}`,
  ]);
};

const currencyCode = (scope: Scope, v: Call): string => {
  const code = v.options["currency"];
  const display = literalOr(v.options, "currencyDisplay", "symbol");
  return callCode(`${scope.support}.currency`, [
    numberCode(scope, v),
    code === undefined
      ? '"XXX"'
      : OptionValue.$is("Literal")(code)
        ? kotlinString(code.value.toUpperCase())
        : stringCode(scope, code.value),
    `${scope.support}.Display.${Match.value(display).pipe(
      Match.when("narrowSymbol", () => "NARROW_SYMBOL"),
      Match.when("code", () => "CODE"),
      Match.when("name", () => "NAME"),
      Match.when("never", () => "HIDDEN"),
      Match.orElse(() => "SYMBOL"),
    )}`,
    styleCode(scope, resolvedFor(v), hasKnownDigits(v)),
    localizationName,
    ...(literalOr(v.options, "currencySign", "") === "accounting" ? ["accounting = true"] : []),
  ]);
};

const unitCode = (scope: Scope, v: Call): string => {
  const unit = literalOr(v.options, "unit", "");
  if (!Arr.contains(units, unit)) return kotlinString(`{${fallbackSourceOf(v)}}`);
  const width = Match.value(literalOr(v.options, "unitDisplay", "short")).pipe(
    Match.when("long", () => "WIDE"),
    Match.when("narrow", () => "NARROW"),
    Match.orElse(() => "SHORT"),
  );
  return callCode(`${scope.support}.measure`, [
    numberCode(scope, v),
    `MeasureUnit.${unit.toUpperCase().replaceAll("-", "_")}`,
    `MeasureFormat.FormatWidth.${width}`,
    styleCode(scope, resolvedFor(v)),
    localizationName,
  ]);
};

/** Kotlin that formats a value as the reference would, in the resources' localization. */
const formatCode = (scope: Scope, value: Value): string =>
  Value.$match(value, {
    Literal: (v) => kotlinString(v.text),
    Fallback: (v) => kotlinString(`{${v.source}}`),
    Param: (v) =>
      Match.value(typeOf(scope, v.name)).pipe(
        Match.when("text", () => nameOf(scope, v.name)),
        Match.when("instant", () => `${nameOf(scope, v.name)}.toString()`),
        // Only `:l10n:list` formats a list.
        Match.when("list", () => kotlinString(`{$${v.name}}`)),
        Match.orElse(() =>
          callCode(`${scope.support}.decimal`, [
            numberCode(scope, v),
            styleCode(scope, resolvedOf({})),
            localizationName,
          ]),
        ),
      ),
    Call: (v) => {
      if (v.fn === "l10n:list") return listCode(scope, v);
      if (isListParam(scope, v.operand)) return kotlinString(`{${fallbackSourceOf(v)}}`);
      if (v.fn === "l10n:relativeTime") return relativeTimeCode(scope, v);
      if (v.fn === "string") return stringCode(scope, v);
      if (isTemporal(v.fn)) return temporalCode(scope, v);
      if (v.fn === "currency") return currencyCode(scope, v);
      if (v.fn === "unit") return unitCode(scope, v);
      return callCode(`${scope.support}.${v.fn === "percent" ? "percent" : "decimal"}`, [
        numberCode(scope, v),
        styleCode(scope, resolvedFor(v)),
        localizationName,
      ]);
    },
  });

const categoryCode = (scope: Scope, selector: Selector, digits: string): string =>
  callCode(`${scope.support}.${selector.how === "ordinal" ? "ordinal" : "cardinal"}`, [
    digits,
    localizationName,
  ]);

const digitsCode = (scope: Scope, selector: Selector, number: string): string =>
  callCode(`${scope.support}.digits`, [number, styleCode(scope, pluralResolved(selector))]);

/** Kotlin that returns a resource's text, its values formatted first. */
const lookupCode = (
  scope: Scope,
  resource: Resource,
  numberOf: (selector: Selector) => string,
): string => {
  const args = Arr.map(resource.args, (a) => formatCode(scope, a.value));
  const id = scope.resourceId(resource.key);
  if (!scope.isPlural(resource.key)) {
    return `return ${callCode(`${scope.support}.text`, ["res", id, ...args])}`;
  }
  const category = ResourceBody.$match(resource.body, {
    Text: () => '"other"',
    Plural: ({ selector }) =>
      categoryCode(scope, selector, digitsCode(scope, selector, numberOf(selector))),
  });
  return `return ${callCode(`${scope.support}.plural`, ["res", id, category, ...args])}`;
};

interface State {
  /** The next local's number, across the whole function. */
  readonly counter: { next: number };
  /** Locals that hold a selector's number, by its name. */
  readonly numbers: R.ReadonlyRecord<string, string>;
}

/** A `when` with a subject, or none to test each condition in turn. */
const whenCode = (
  subject: string,
  cases: ReadonlyArray<readonly [string, string]>,
  otherwise: string,
): string =>
  `when ${subject === "" ? "" : `(${subject}) `}{\n${Arr.join(
    Arr.map(
      [...cases, ["else", otherwise] as const],
      ([condition, code]) => `    ${condition} -> {\n${indent(code, 2)}\n    }`,
    ),
    "\n",
  )}\n}`;

/** Kotlin statements for a dispatch; every path returns. */
export const dispatchCode = (
  scope: Scope,
  dispatch: Dispatch,
  selectorValue: (selector: Selector) => Value,
  state: State = { counter: { next: 0 }, numbers: {} },
): string => {
  if (Dispatch.$is("Unit")(dispatch)) {
    return lookupCode(
      scope,
      dispatch.resource,
      (selector) => state.numbers[selector.name] ?? selectionCode(scope, selectorValue(selector)),
    );
  }
  const { selector, branches } = dispatch;
  const value = selectorValue(selector);
  const { equals, others } = splitBranches(branches);
  const last = (sub: (tree: Dispatch) => string) =>
    Option.match(Arr.last(others), { onNone: () => 'return ""', onSome: (b) => sub(b.tree) });
  if (selector.how === "string") {
    const sub = (tree: Dispatch) => dispatchCode(scope, tree, selectorValue, state);
    return whenCode(
      `${scope.support}.nfc(${stringCode(scope, value)})`,
      Arr.map(equals, ({ key, tree }) => [kotlinString(key), sub(tree)] as const),
      last(sub),
    );
  }
  const declared = state.numbers[selector.name];
  const ref = declared ?? `_s${state.counter.next++}`;
  const inner: State = { ...state, numbers: { ...state.numbers, [selector.name]: ref } };
  const sub = (tree: Dispatch) => dispatchCode(scope, tree, selectorValue, inner);
  const plural = selector.how === "cardinal" || selector.how === "ordinal";
  // Keys of a selector with digit options match the digits it shows, as text.
  const textual = plural && selector.digits && Arr.isReadonlyArrayNonEmpty(equals);
  const digits = textual
    ? `_d${state.counter.next++}`
    : plural
      ? digitsCode(scope, selector, ref)
      : "";
  const categories = Arr.flatMap(others, ({ world, tree }) =>
    World.$is("Category")(world) && world.category !== "other"
      ? [[kotlinString(world.category), sub(tree)] as const]
      : [],
  );
  const rest = Arr.isReadonlyArrayEmpty(categories)
    ? last(sub)
    : whenCode(categoryCode(scope, selector, digits), categories, last(sub));
  const body = Arr.isReadonlyArrayEmpty(equals)
    ? rest
    : whenCode(
        "",
        Arr.map(
          equals,
          ({ key, tree }) =>
            [
              textual ? `${digits} == ${kotlinString(key)}` : `${ref} == ${numberLiteral(key)}`,
              sub(tree),
            ] as const,
        ),
        rest,
      );
  const bindings = [
    ...(declared === undefined ? [`val ${ref} = ${selectionCode(scope, value)}`] : []),
    ...(textual ? [`val ${digits} = ${digitsCode(scope, selector, ref)}`] : []),
  ];
  return Arr.join([...bindings, body], "\n");
};
