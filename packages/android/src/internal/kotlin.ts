// Kotlin for the generated accessors: each value the reference would format
// becomes a call into the support object, with its options resolved here, at
// build time, through `Intl` as the reference resolves them.
import { directionOf } from "@thomasfosterau/effect-l10n/messageformat/Formatter";
import * as Array from "effect/Array";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as String from "effect/String";
import {
  type Call,
  camelCase,
  dateSkeleton,
  Dispatch,
  fallbackSourceOf,
  hasKnownDigits,
  inputZone,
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
  Array.join(
    Array.map(code.split("\n"), (line) => (line === "" ? line : `${"    ".repeat(depth)}${line}`)),
    "\n",
  );

const stringEscapes: Record.ReadonlyRecord<string, string> = {
  "\\": "\\\\",
  '"': '\\"',
  $: "\\$",
  "\n": "\\n",
  "\r": "\\r",
  "\t": "\\t",
};

/** A Kotlin string literal. */
export const kotlinString = (text: string): string =>
  `"${text.replaceAll(/[\\"$]|[\p{Cc}\p{Cf}]|[^\S ]/gu, (character) =>
    Option.getOrElse(Record.get(stringEscapes, character), () =>
      character.length === 1 && character !== "\u200D"
        ? `\\u${character.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}`
        : character,
    ),
  )}"`;

/** Kotlin's hard keywords, which no name can be without backticks. */
const keywords = String.split(
  "as break class continue do else false for fun if in interface is null object package return super this throw true try typealias typeof val var when while",
  " ",
);

/** A name as Kotlin code can say it. */
export const escapeKeyword = (name: string): string =>
  Array.contains(keywords, name) ? `\`${name}\`` : name;

/** A Kotlin identifier for a name: `lowerCamelCase`, or `UpperCamelCase` for types. */
export const kotlinIdentifier = (name: string, upper = false): string => {
  const joined = camelCase(name, upper);
  const safe = joined === "" ? "`_`" : /^\p{N}/u.test(joined) ? `_${joined}` : joined;
  return escapeKeyword(safe);
};

/** Each parameter type in Kotlin. */
export const kotlinTypes = {
  text: "String",
  integer: "Int",
  number: "Double",
  instant: "Instant",
  list: "List<String>",
} satisfies Record.ReadonlyRecord<ParamType, string>;

/** The calls generated code makes that each platform's support object has its own of. */
export interface Platform {
  /** Reads an instant's milliseconds. */
  readonly milliseconds: string;
  /** One of `Intl`'s rounding modes. */
  readonly rounding: (scope: Pick<Scope, "support">, mode: string) => string;
  /** What a number is rounded to a multiple of, as decimal text. */
  readonly increment: (text: string) => string;
  /** The text a string selector compares, and a key it may equal. */
  readonly subject: (scope: Scope, text: string) => string;
  readonly key: (text: string) => string;
  /** A resource's text, its arguments filled in. */
  readonly text: (scope: Scope, id: string, args: ReadonlyArray<string>) => string;
  /** Formats a number, given the code for it: a parameter's, or a call's. */
  readonly number: (scope: Scope, value: Value, number: string) => string;
  /** Formats an instant, given the code for it and its zone. */
  readonly date: (scope: Scope, call: Call, instant: string, zone: string) => string;
  /** What `relativeTime` takes to format its number. */
  readonly relativeTime: (scope: Scope) => ReadonlyArray<string>;
}

/** What generated code needs to know about a message's parameters. */
export interface Scope {
  readonly platform: Platform;
  readonly types: Record.ReadonlyRecord<string, ParamType>;
  /** Kotlin names by parameter name. */
  readonly names: Record.ReadonlyRecord<string, string>;
  /** The support object's name. */
  readonly support: string;
  /** The locale the text formats in. */
  readonly locale: string;
  /** Whether that is the localization the code is for, rather than the one its text fell back to. */
  readonly isOwn: boolean;
  /** The Kotlin expression for a resource: `R.string.greeting`. */
  readonly resourceId: (key: string) => string;
  /** Whether a key is a `<plurals>`. */
  readonly isPlural: (key: string) => boolean;
  /** Whether a list isolates the items that run the other way. */
  readonly bidiIsolation: "default" | "none";
}

/** The generated code's name for the localization the resources are in. */
export const localizationName = "_l";

/** Kotlin for the tag of the locale the text formats in. */
export const localizationCode = ({ isOwn, locale }: Scope): string =>
  isOwn ? localizationName : kotlinString(locale);

const nameOf = (scope: Scope, param: string): string =>
  scope.names[param] ?? kotlinIdentifier(param);
const typeOf = (scope: Scope, param: string): ParamType => scope.types[param] ?? "text";

const doubleLiteral = (count: number): string => {
  const text = globalThis.String(count);
  return /^-?\d+$/.test(text) ? `${text}.0` : text.replace("e+", "e");
};

const numberLiteral = (text: string): string => {
  const count = Number(text);
  return Number.isFinite(count) && text.trim() !== "" ? doubleLiteral(count) : "Double.NaN";
};

/** A value's number, before any function's rounding for display. */
const numberCode = (scope: Scope, value: Value): string =>
  Value.$match(value, {
    Literal: (literal) => numberLiteral(literal.text),
    Fallback: () => "Double.NaN",
    Param: (param) =>
      Match.value(typeOf(scope, param.name)).pipe(
        Match.when("number", () => nameOf(scope, param.name)),
        Match.when("integer", () => `${nameOf(scope, param.name)}.toDouble()`),
        Match.when(
          "instant",
          () => `${nameOf(scope, param.name)}.${scope.platform.milliseconds}.toDouble()`,
        ),
        Match.when("list", () => "Double.NaN"),
        Match.orElse(() => `(${nameOf(scope, param.name)}.toDoubleOrNull() ?: Double.NaN)`),
      ),
    Call: (call) => {
      const operand = Option.match(call.operand, {
        onNone: () => "Double.NaN",
        onSome: (options) => numberCode(scope, options),
      });
      if (call.fn === "integer") {
        // An `Int` has no fraction to lose.
        const whole = Option.exists(
          call.operand,
          (options) => Value.$is("Param")(options) && typeOf(scope, options.name) === "integer",
        );
        return whole ? operand : `${scope.support}.truncate(${operand})`;
      }
      if (call.fn === "offset") return `(${operand} + ${doubleLiteral(offsetOf(call))})`;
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
    Literal: (literal) => kotlinString(literal.text),
    Fallback: () => '""',
    Param: (param) =>
      Match.value(typeOf(scope, param.name)).pipe(
        Match.when("text", () => nameOf(scope, param.name)),
        Match.when("number", () => `${scope.support}.plain(${nameOf(scope, param.name)})`),
        Match.when("list", () => '""'),
        Match.orElse(() => `${nameOf(scope, param.name)}.toString()`),
      ),
    Call: (call) =>
      call.fn === "string"
        ? Option.match(call.operand, {
            onNone: () => '""',
            onSome: (options) => stringCode(scope, options),
          })
        : isTemporal(call.fn)
          ? `${instantCode(scope, value, "null")}.toString()`
          : `${scope.support}.plain(${numberCode(scope, value)})`,
  });

/** Kotlin for a value's instant; `zone` is the one a literal without an offset is in. */
const instantCode = (scope: Scope, value: Value, zone: string): string =>
  Value.$match(value, {
    Literal: (literal) => `${scope.support}.instant(${kotlinString(literal.text)}, ${zone})`,
    Fallback: () => `${scope.support}.instant("", ${zone})`,
    Param: (param) =>
      Match.value(typeOf(scope, param.name)).pipe(
        Match.when("instant", () => nameOf(scope, param.name)),
        Match.when("text", () => `${scope.support}.instant(${nameOf(scope, param.name)}, ${zone})`),
        Match.when("list", () => `${scope.support}.instant("", ${zone})`),
        Match.orElse(() => `${scope.support}.instant(${numberCode(scope, param)})`),
      ),
    Call: (call) =>
      Option.match(call.operand, {
        onNone: () => `${scope.support}.instant("", ${zone})`,
        onSome: (options) => instantCode(scope, options, zone),
      }),
  });

/** Java's rounding modes for `Intl`'s. */
export const roundingModes: Record.ReadonlyRecord<string, string> = {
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

const signs: Record.ReadonlyRecord<string, string> = {
  always: "ALWAYS",
  exceptZero: "EXCEPT_ZERO",
  never: "NEVER",
};

/** The Kotlin `NumberStyle` for resolved `Intl` options. */
export const styleCode = (
  scope: Pick<Scope, "platform" | "support">,
  resolved: Option.Option<Intl.ResolvedNumberFormatOptions>,
  withFraction = true,
): string => {
  const fields = Option.match(resolved, {
    onNone: () => [],
    onSome: (formatOptions) => {
      const least = formatOptions.minimumSignificantDigits;
      const maxFraction = formatOptions.maximumFractionDigits ?? 0;
      const increment = formatOptions.roundingIncrement ?? 1;
      const mode = formatOptions.roundingMode ?? "halfExpand";
      return Array.getSomes([
        formatOptions.minimumIntegerDigits === 1
          ? Option.none()
          : Option.some(`integer = ${formatOptions.minimumIntegerDigits}`),
        least === undefined
          ? withFraction && formatOptions.minimumFractionDigits !== undefined
            ? Option.some(`fraction = ${formatOptions.minimumFractionDigits}..${maxFraction}`)
            : Option.none()
          : Option.some(
              `significant = ${least}..${formatOptions.maximumSignificantDigits ?? least}`,
            ),
        formatOptions.useGrouping === false ? Option.some("grouping = false") : Option.none(),
        Option.map(
          Record.get(signs, formatOptions.signDisplay ?? "auto"),
          (sign) => `sign = ${scope.support}.Sign.${sign}`,
        ),
        mode === "halfExpand"
          ? Option.none()
          : Option.some(`rounding = ${scope.platform.rounding(scope, mode)}`),
        increment === 1
          ? Option.none()
          : Option.some(
              `increment = ${scope.platform.increment((increment * 10 ** -maxFraction).toFixed(maxFraction))}`,
            ),
      ]);
    },
  });
  return `${scope.support}.NumberStyle(${Array.join(fields, ", ")})`;
};

const isListParam = (scope: Scope, operand: Option.Option<Value>): boolean =>
  Option.exists(
    operand,
    (options) => Value.$is("Param")(options) && typeOf(scope, options.name) === "list",
  );

/** A list's strings: its parameter, through any call that passes it on. */
const itemsCode = (scope: Scope, value: Value): string =>
  Value.$match(value, {
    Literal: () => "emptyList()",
    Fallback: () => "emptyList()",
    Param: (param) => nameOf(scope, param.name),
    Call: (call) =>
      Option.match(call.operand, {
        onNone: () => "emptyList()",
        onSome: (options) => itemsCode(scope, options),
      }),
  });

export const callCode = (name: string, args: ReadonlyArray<string>): string =>
  `${name}(${Array.join(args, ", ")})`;

const listCode = (scope: Scope, value: Call): string => {
  const patterns = listPatternsOf(value, scope.locale);
  const ending = ({ pair, end }: ListPatterns.Ending) => [
    `pair = ${kotlinString(pair[0])} to ${kotlinString(pair[1])}`,
    `end = ${kotlinString(end[0])} to ${kotlinString(end[1])}`,
  ];
  const special = Array.map(patterns.special, (each) =>
    callCode(`${scope.support}.Ending`, [
      // Not every platform's expressions know scripts.
      `Regex(${kotlinString(each.matches.replace("\\P{Script=Hebrew}", "[^\u0591-\u05F4\uFB1D-\uFB4F]"))})`,
      ...ending(each),
    ]),
  );
  return callCode(`${scope.support}.list`, [
    itemsCode(scope, value),
    ...ending(patterns),
    `start = ${kotlinString(patterns.start)}`,
    `middle = ${kotlinString(patterns.middle)}`,
    ...(Array.isReadonlyArrayEmpty(special) ? [] : [`special = ${callCode("listOf", special)}`]),
    ...(directionOf(scope.locale) === "rtl" ? ["rightToLeft = true"] : []),
    ...(scope.bidiIsolation === "none" ? ["isolating = false"] : []),
  ]);
};

const mapCode = (entries: ReadonlyArray<readonly [string, string]>): string =>
  Array.isReadonlyArrayEmpty(entries)
    ? "emptyMap()"
    : callCode(
        "mapOf",
        Array.map(entries, ([key, text]) => `${key} to ${kotlinString(text)}`),
      );

const relativeTimeCode = (scope: Scope, value: Call): string => {
  const { past, future, named } = relativeTimeOf(value, scope.locale);
  const patterns = (each: RelativeTime.Patterns) =>
    mapCode(Array.map(Record.toEntries(each), ([key, text]) => [kotlinString(key), text] as const));
  return callCode(`${scope.support}.relativeTime`, [
    numberCode(scope, value),
    `past = ${patterns(past)}`,
    `future = ${patterns(future)}`,
    `named = ${mapCode(Array.map(named, ([count, text]) => [doubleLiteral(count), text] as const))}`,
    ...scope.platform.relativeTime(scope),
    `localization = ${localizationCode(scope)}`,
  ]);
};

const temporalCode = (scope: Scope, call: Call): string => {
  const zone = call.options["timeZone"];
  const input = OptionValue.$is("Literal")(zone) && zone.value === "input";
  const zoneCode =
    zone === undefined
      ? "null"
      : OptionValue.$is("Literal")(zone)
        ? kotlinString(input ? inputZone(call) : zone.value)
        : stringCode(scope, zone.value);
  return scope.platform.date(
    scope,
    call,
    instantCode(scope, call, input ? '"UTC"' : "null"),
    zoneCode,
  );
};

const currencyCode = (scope: Scope, call: Call, number: string): string => {
  const code = call.options["currency"];
  const display = literalOr(call.options, "currencyDisplay", "symbol");
  return callCode(`${scope.support}.currency`, [
    number,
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
    styleCode(scope, resolvedFor(call), hasKnownDigits(call)),
    localizationCode(scope),
    ...(literalOr(call.options, "currencySign", "") === "accounting" ? ["accounting = true"] : []),
  ]);
};

const unitCode = (scope: Scope, call: Call, number: string): string => {
  const unit = literalOr(call.options, "unit", "");
  if (!Array.contains(units, unit)) return kotlinString(`{${fallbackSourceOf(call)}}`);
  const width = Match.value(literalOr(call.options, "unitDisplay", "short")).pipe(
    Match.when("long", () => "WIDE"),
    Match.when("narrow", () => "NARROW"),
    Match.orElse(() => "SHORT"),
  );
  return callCode(`${scope.support}.measure`, [
    number,
    `MeasureUnit.${unit.toUpperCase().replaceAll("-", "_")}`,
    `MeasureFormat.FormatWidth.${width}`,
    styleCode(scope, resolvedFor(call)),
    localizationCode(scope),
  ]);
};

const numberFormatCode = (scope: Scope, value: Value, number: string): string => {
  if (Value.$is("Call")(value)) {
    if (value.fn === "currency") return currencyCode(scope, value, number);
    if (value.fn === "unit") return unitCode(scope, value, number);
  }
  const isPercent = Value.$is("Call")(value) && value.fn === "percent";
  return callCode(`${scope.support}.${isPercent ? "percent" : "decimal"}`, [
    number,
    styleCode(scope, Value.$is("Call")(value) ? resolvedFor(value) : resolvedOf({})),
    localizationCode(scope),
  ]);
};

/** Android's: its ICU, its time and its resources. */
export const android: Platform = {
  milliseconds: "toEpochMilli()",
  rounding: (_, mode) => `RoundingMode.${roundingModes[mode] ?? "HALF_UP"}`,
  increment: (text) => `BigDecimal("${text}")`,
  subject: (scope, text) => `${scope.support}.nfc(${text})`,
  key: kotlinString,
  text: (scope, id, args) => callCode(`${scope.support}.text`, ["res", id, ...args]),
  number: numberFormatCode,
  date: (scope, call, instant, zone) => {
    const calendar = literalOr(call.options, "calendar", "");
    return callCode(`${scope.support}.date`, [
      instant,
      kotlinString(dateSkeleton(call)),
      `zone = ${zone}`,
      ...(calendar === "" ? [] : [`calendar = ${kotlinString(calendar)}`]),
      `localization = ${localizationCode(scope)}`,
    ]);
  },
  relativeTime: () => [],
};

/** Kotlin that formats a value as the reference would, in the text's locale. */
const formatCode = (scope: Scope, value: Value): string =>
  Value.$match(value, {
    Literal: (literal) => kotlinString(literal.text),
    Fallback: (fallback) => kotlinString(`{${fallback.source}}`),
    Param: (param) =>
      Match.value(typeOf(scope, param.name)).pipe(
        Match.when("text", () => nameOf(scope, param.name)),
        Match.when("instant", () => `${nameOf(scope, param.name)}.toString()`),
        // Only `:l10n:list` formats a list.
        Match.when("list", () => kotlinString(`{$${param.name}}`)),
        Match.orElse(() => scope.platform.number(scope, param, numberCode(scope, param))),
      ),
    Call: (call) => {
      if (call.fn === "l10n:list") return listCode(scope, call);
      if (isListParam(scope, call.operand)) return kotlinString(`{${fallbackSourceOf(call)}}`);
      if (call.fn === "l10n:relativeTime") return relativeTimeCode(scope, call);
      if (call.fn === "string") return stringCode(scope, call);
      if (isTemporal(call.fn)) return temporalCode(scope, call);
      return scope.platform.number(scope, call, numberCode(scope, call));
    },
  });

const categoryCode = (scope: Scope, selector: Selector, digits: string): string =>
  callCode(`${scope.support}.${selector.how === "ordinal" ? "ordinal" : "cardinal"}`, [
    digits,
    localizationCode(scope),
  ]);

const digitsCode = (scope: Scope, selector: Selector, number: string): string =>
  callCode(`${scope.support}.digits`, [number, styleCode(scope, pluralResolved(selector))]);

/** Kotlin that returns a resource's text, its values formatted first. */
const lookupCode = (
  scope: Scope,
  resource: Resource,
  numberOf: (selector: Selector) => string,
): string => {
  const args = Array.map(resource.args, (arg) => formatCode(scope, arg.value));
  const id = scope.resourceId(resource.key);
  if (!scope.isPlural(resource.key)) {
    return `return ${scope.platform.text(scope, id, args)}`;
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
  readonly numbers: Record.ReadonlyRecord<string, string>;
}

/** A `when` with a subject, or none to test each condition in turn. */
const whenCode = (
  subject: string,
  cases: ReadonlyArray<readonly [string, string]>,
  otherwise: string,
): string =>
  `when ${subject === "" ? "" : `(${subject}) `}{\n${Array.join(
    Array.map(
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
    Option.match(Array.last(others), {
      onNone: () => 'return ""',
      onSome: (other) => sub(other.tree),
    });
  if (selector.how === "string") {
    const sub = (tree: Dispatch) => dispatchCode(scope, tree, selectorValue, state);
    return whenCode(
      scope.platform.subject(scope, stringCode(scope, value)),
      Array.map(equals, ({ key, tree }) => [scope.platform.key(key), sub(tree)] as const),
      last(sub),
    );
  }
  const declared = state.numbers[selector.name];
  const ref = declared ?? `_s${state.counter.next++}`;
  const inner: State = { ...state, numbers: { ...state.numbers, [selector.name]: ref } };
  const sub = (tree: Dispatch) => dispatchCode(scope, tree, selectorValue, inner);
  const plural = selector.how === "cardinal" || selector.how === "ordinal";
  // Keys of a selector with digit options match the digits it shows, as text.
  const textual = plural && selector.digits && Array.isReadonlyArrayNonEmpty(equals);
  const digits = textual
    ? `_d${state.counter.next++}`
    : plural
      ? digitsCode(scope, selector, ref)
      : "";
  const categories = Array.flatMap(others, ({ world, tree }) =>
    World.$is("Category")(world) && world.category !== "other"
      ? [[kotlinString(world.category), sub(tree)] as const]
      : [],
  );
  const rest = Array.isReadonlyArrayEmpty(categories)
    ? last(sub)
    : whenCode(categoryCode(scope, selector, digits), categories, last(sub));
  const body = Array.isReadonlyArrayEmpty(equals)
    ? rest
    : whenCode(
        "",
        Array.map(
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
  return Array.join([...bindings, body], "\n");
};
