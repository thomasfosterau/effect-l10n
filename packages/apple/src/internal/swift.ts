// Swift for the generated accessors: each value the reference would format
// becomes a call into the support enum, with its options resolved here, at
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

/** A Swift string literal. */
export const swiftString = (text: string): string =>
  `"${Array.join(
    Array.map(globalThis.Array.from(text), (character) => {
      if (character === "\\") return "\\\\";
      if (character === '"') return '\\"';
      if (character === "\n") return "\\n";
      if (character === "\r") return "\\r";
      if (character === "\t") return "\\t";
      const code = character.codePointAt(0) ?? 0;
      return code < 0x20 || (code >= 0x2066 && code <= 0x2069) || code === 0x7f
        ? `\\u{${code.toString(16)}}`
        : character;
    }),
    "",
  )}"`;

const keywords = String.split(
  "Any Self Type actor as associatedtype await break case catch class continue default defer deinit do else enum extension fallthrough false fileprivate for func guard if import in init inout internal is let nil open operator precedencegroup private protocol public repeat rethrows return self some static struct subscript super switch throw throws true try typealias var where while",
  " ",
);

/** A Swift identifier for a name: `lowerCamelCase`, or `UpperCamelCase` for types. */
export const swiftIdentifier = (name: string, upper = false): string => {
  const joined = camelCase(name, upper);
  const safe = joined === "" ? "_" : /^\p{N}/u.test(joined) ? `_${joined}` : joined;
  return Array.contains(keywords, safe) ? `\`${safe}\`` : safe;
};

/** Each parameter type in Swift. */
export const swiftTypes = {
  text: "String",
  integer: "Int",
  number: "Double",
  instant: "Date",
  list: "[String]",
} satisfies Record.ReadonlyRecord<ParamType, string>;

/** What generated code needs to know about a message's parameters. */
export interface Scope {
  readonly types: Record.ReadonlyRecord<string, ParamType>;
  /** Swift names by parameter name. */
  readonly names: Record.ReadonlyRecord<string, string>;
  /** The support enum's name. */
  readonly support: string;
  /** The locale the code is for. */
  readonly locale: string;
  /** The locale the code's text formats in: its own, or the locale the text is from. */
  readonly format: string;
  /** Whether the code returns text or a `LocalizedStringResource`. */
  readonly returns: "text" | "resource";
  /** Whether a list isolates the items that run the other way. */
  readonly bidiIsolation: "default" | "none";
}

const nameOf = (scope: Scope, param: string): string =>
  scope.names[param] ?? swiftIdentifier(param);
const typeOf = (scope: Scope, param: string): ParamType => scope.types[param] ?? "text";

/**
 * The expression for the locale the code's text formats in: the runtime's
 * localization when the text is the locale's own, else the text's locale,
 * which the accessor passes wherever Foundation would otherwise pick by the
 * app's language.
 */
const formatExpr = (scope: Scope): string =>
  scope.format === scope.locale ? "__localization" : swiftString(scope.format);

const numberLiteral = (text: string): string => {
  const count = Number(text);
  return Number.isFinite(count) && text.trim() !== ""
    ? `Double(${globalThis.String(count)})`
    : "Double.nan";
};

/** A value's number, before any function's rounding for display. */
const numberCode = (scope: Scope, value: Value): string =>
  Value.$match(value, {
    Literal: (literal) => numberLiteral(literal.text),
    Fallback: () => "Double.nan",
    Param: (param) =>
      Match.value(typeOf(scope, param.name)).pipe(
        Match.when("number", () => nameOf(scope, param.name)),
        Match.when("integer", () => `Double(${nameOf(scope, param.name)})`),
        Match.when("instant", () => `(${nameOf(scope, param.name)}.timeIntervalSince1970 * 1000)`),
        Match.when("list", () => "Double.nan"),
        Match.orElse(() => `(Double(${nameOf(scope, param.name)}) ?? Double.nan)`),
      ),
    Call: (call) => {
      const operand = Option.match(call.operand, {
        onNone: () => "Double.nan",
        onSome: (options) => numberCode(scope, options),
      });
      if (call.fn === "integer") return `${operand}.rounded(.towardZero)`;
      if (call.fn === "offset") return `(${operand} + ${globalThis.String(offsetOf(call))})`;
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
    Literal: (literal) => swiftString(literal.text),
    Fallback: () => '""',
    Param: (param) =>
      Match.value(typeOf(scope, param.name)).pipe(
        Match.when("text", () => nameOf(scope, param.name)),
        Match.when("integer", () => `String(${nameOf(scope, param.name)})`),
        Match.when("number", () => `${scope.support}.plain(${nameOf(scope, param.name)})`),
        Match.when("list", () => '""'),
        Match.orElse(() => `${nameOf(scope, param.name)}.description`),
      ),
    Call: (call) =>
      call.fn === "string"
        ? Option.match(call.operand, {
            onNone: () => '""',
            onSome: (options) => stringCode(scope, options),
          })
        : isTemporal(call.fn)
          ? `${dateCode(scope, value)}.description`
          : `${scope.support}.plain(${numberCode(scope, value)})`,
  });

/** Swift for a value's date; `zone` is the argument naming the zone a literal without an offset is in. */
const dateCode = (scope: Scope, value: Value, zone = ""): string =>
  Value.$match(value, {
    Literal: (literal) => `${scope.support}.date(literal: ${swiftString(literal.text)}${zone})`,
    Fallback: () => "Date(timeIntervalSince1970: 0)",
    Param: (param) =>
      Match.value(typeOf(scope, param.name)).pipe(
        Match.when("instant", () => nameOf(scope, param.name)),
        Match.when(
          "text",
          () => `${scope.support}.date(literal: ${nameOf(scope, param.name)}${zone})`,
        ),
        Match.when("list", () => "Date(timeIntervalSince1970: 0)"),
        Match.orElse(
          () => `Date(timeIntervalSince1970: Double(${nameOf(scope, param.name)}) / 1000)`,
        ),
      ),
    Call: (call) =>
      Option.match(call.operand, {
        onNone: () => "Date(timeIntervalSince1970: 0)",
        onSome: (options) => dateCode(scope, options, zone),
      }),
  });

/** Swift's rounding rules for `Intl` rounding modes. */
export const roundingRules: Record.ReadonlyRecord<string, string> = {
  ceil: ".up",
  floor: ".down",
  expand: ".awayFromZero",
  trunc: ".towardZero",
  halfExpand: ".toNearestOrAwayFromZero",
  halfEven: ".toNearestOrEven",
};

const presentations: Record.ReadonlyRecord<string, string> = {
  symbol: ".standard",
  narrowSymbol: ".narrow",
  code: ".isoCode",
  name: ".fullName",
};

/** Foundation's units for CLDR unit identifiers. */
export const units: Record.ReadonlyRecord<string, string> = {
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

/** Foundation's calendars for CLDR calendar identifiers. */
export const calendars: Record.ReadonlyRecord<string, string> = {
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
    increment === 1 ? undefined : `increment: ${globalThis.String(increment * 10 ** -maxFraction)}`,
  ];
  return `.init(${Array.join(
    Array.filter(fields, (field): field is string => field !== undefined),
    ", ",
  )})`;
};

const isListParam = (scope: Scope, operand: Option.Option<Value>): boolean =>
  Option.exists(
    operand,
    (options) => Value.$is("Param")(options) && typeOf(scope, options.name) === "list",
  );

/** A list's strings: its parameter, through any call that passes it on. */
const itemsCode = (scope: Scope, value: Value): string =>
  Value.$match(value, {
    Literal: () => "[]",
    Fallback: () => "[]",
    Param: (param) => nameOf(scope, param.name),
    Call: (call) =>
      Option.match(call.operand, {
        onNone: () => "[]",
        onSome: (options) => itemsCode(scope, options),
      }),
  });

const listCode = (scope: Scope, value: Call): string => {
  const patterns = listPatternsOf(value, scope.format);
  const last = ([before, after]: ListPatterns.Last) =>
    `(${swiftString(before)}, ${swiftString(after)})`;
  const special = Array.map(
    patterns.special,
    ({ matches, pair, end }) => `(${swiftString(matches)}, ${last(pair)}, ${last(end)})`,
  );
  const args = [
    itemsCode(scope, value),
    `pair: ${last(patterns.pair)}`,
    `start: ${swiftString(patterns.start)}`,
    `middle: ${swiftString(patterns.middle)}`,
    `end: ${last(patterns.end)}`,
    ...(Array.isReadonlyArrayEmpty(special) ? [] : [`special: [${Array.join(special, ", ")}]`]),
    ...(directionOf(scope.format) === "rtl" ? ["rightToLeft: true"] : []),
    ...(scope.bidiIsolation === "none" ? ["isolating: false"] : []),
  ];
  return `${scope.support}.list(${Array.join(args, ", ")})`;
};

const dictionary = (entries: ReadonlyArray<readonly [string, string]>): string =>
  Array.isReadonlyArrayEmpty(entries)
    ? "[:]"
    : `[${Array.join(
        Array.map(entries, ([key, text]) => `${key}: ${swiftString(text)}`),
        ", ",
      )}]`;

const relativeTimeCode = (scope: Scope, value: Call): string => {
  const { past, future, named } = relativeTimeOf(value, scope.format);
  const patterns = (each: RelativeTime.Patterns) =>
    dictionary(
      Array.map(Record.toEntries(each), ([key, text]) => [swiftString(key), text] as const),
    );
  const names = dictionary(
    Array.map(named, ([count, text]) => [globalThis.String(count), text] as const),
  );
  return `${scope.support}.relativeTime(${numberCode(scope, value)}, past: ${patterns(past)}, future: ${patterns(future)}, named: ${names}, ${formatExpr(scope)}, __locale)`;
};

const temporalCode = (scope: Scope, call: Call): string => {
  const zone = call.options["timeZone"];
  const input = zone !== undefined && OptionValue.$is("Literal")(zone) && zone.value === "input";
  const zoneCode =
    zone === undefined
      ? "nil"
      : OptionValue.$is("Literal")(zone)
        ? swiftString(input ? inputZone(call) : zone.value)
        : stringCode(scope, zone.value);
  const calendar = calendars[literalOr(call.options, "calendar", "")];
  return `${scope.support}.date(${dateCode(scope, call, input ? ', in: TimeZone(identifier: "UTC")' : "")}, template: ${swiftString(dateSkeleton(call))}, timeZone: ${zoneCode}, calendar: ${calendar ?? "nil"}, locale: __locale)`;
};

/** Swift that formats a value as the reference would, in `__locale`. */
const formatCode = (scope: Scope, value: Value): string =>
  Value.$match(value, {
    Literal: (literal) => swiftString(literal.text),
    Fallback: (fallback) => swiftString(`{${fallback.source}}`),
    Param: (param) =>
      Match.value(typeOf(scope, param.name)).pipe(
        Match.when("text", () => nameOf(scope, param.name)),
        Match.when("instant", () => `${nameOf(scope, param.name)}.description`),
        // Only `:l10n:list` formats a list.
        Match.when("list", () => swiftString(`{$${param.name}}`)),
        Match.orElse(
          () =>
            `${scope.support}.decimal(${numberCode(scope, param)}, ${Option.match(resolvedOf({}), {
              onNone: () => ".init()",
              onSome: (resolved) => styleCode(resolved, true),
            })}, __locale)`,
        ),
      ),
    Call: (call) => {
      if (call.fn === "l10n:list") return listCode(scope, call);
      if (isListParam(scope, call.operand)) return swiftString(`{${fallbackSourceOf(call)}}`);
      if (call.fn === "l10n:relativeTime") return relativeTimeCode(scope, call);
      if (call.fn === "string") return stringCode(scope, call);
      if (isTemporal(call.fn)) return temporalCode(scope, call);
      const number = numberCode(scope, call);
      const style = (fraction: boolean) =>
        Option.match(resolvedFor(call), {
          onNone: () => ".init()",
          onSome: (resolved) => styleCode(resolved, fraction),
        });
      return Match.value(call.fn).pipe(
        Match.when(
          "percent",
          () => `${scope.support}.percent(${number}, ${style(true)}, __locale)`,
        ),
        Match.when("currency", () => {
          const code = call.options["currency"];
          const codeSwift =
            code === undefined
              ? '"XXX"'
              : OptionValue.$is("Literal")(code)
                ? swiftString(code.value.toUpperCase())
                : `${stringCode(scope, code.value)}.uppercased()`;
          const display = literalOr(call.options, "currencyDisplay", "symbol");
          return `${scope.support}.currency(${number}, code: ${codeSwift}, presentation: ${
            presentations[display] ?? ".standard"
          }, hidden: ${display === "never"}, accounting: ${
            literalOr(call.options, "currencySign", "") === "accounting"
          }, ${style(hasKnownDigits(call))}, __locale)`;
        }),
        Match.when("unit", () => {
          const width = Match.value(literalOr(call.options, "unitDisplay", "short")).pipe(
            Match.when("long", () => ".wide"),
            Match.when("narrow", () => ".narrow"),
            Match.orElse(() => ".abbreviated"),
          );
          const unit = units[literalOr(call.options, "unit", "")];
          return unit === undefined
            ? swiftString(`{${fallbackSourceOf(call)}}`)
            : `${scope.support}.measurement(${number}, ${unit}, width: ${width}, ${style(true)}, __locale)`;
        }),
        Match.orElse(() => `${scope.support}.decimal(${number}, ${style(true)}, __locale)`),
      );
    },
  });

/** Swift that returns a resource's text, or the resource, its values formatted first. */
const lookupCode = (scope: Scope, resource: Resource, counter: Option.Option<string>): string => {
  const args = Array.map(resource.args, (arg) => formatCode(scope, arg.value));
  const all = [
    ...args,
    ...Array.map(
      resource.counts === undefined
        ? Option.toArray(counter)
        : Array.map(resource.counts, (value) => selectionCode(scope, value)),
      (character) => `${scope.support}.count(${character})`,
    ),
  ];
  if (scope.returns === "resource") {
    // The interpolated values fill in the format found for the key.
    const values = Array.map(all, (code) => ` \\(${code})`);
    const key = swiftString(resource.key);
    return `return ${scope.support}.resource(${key}, ${key.slice(0, -1)}${Array.join(values, "")}", __localization)`;
  }
  return `return ${scope.support}.string(${swiftString(resource.key)}, [${Array.join(all, ", ")}], __localization${scope.format === scope.locale ? "" : `, ${swiftString(scope.format)}`})`;
};

/** Code indented by `by`, its blank lines left blank. */
export const indent = (code: string, by = "  "): string =>
  Array.join(
    Array.map(code.split("\n"), (line) => (line === "" ? line : `${by}${line}`)),
    "\n",
  );

/** Swift statements for a dispatch; every path returns. */
export const dispatchCode = (
  scope: Scope,
  dispatch: Dispatch,
  selectorValue: (selector: Selector) => Value,
  counters: { next: number },
  numbers: Record.ReadonlyRecord<string, string> = {},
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
  const sub = (tree: Dispatch, extra: Record.ReadonlyRecord<string, string> = {}) =>
    dispatchCode(scope, tree, selectorValue, counters, { ...numbers, ...extra });
  if (selector.how === "string") {
    const cases = Array.map(branches, ({ world, tree }) =>
      World.$is("Equals")(world)
        ? `case ${swiftString(world.key)}:\n${indent(sub(tree))}`
        : `default:\n${indent(sub(tree))}`,
    );
    return `switch ${stringCode(scope, value)} {\n${Array.join(cases, "\n")}\n}`;
  }
  const name = `__s${counters.next++}`;
  const declared = numbers[selector.name];
  const binding = declared === undefined ? `let ${name} = ${selectionCode(scope, value)}\n` : "";
  const ref = declared ?? name;
  const extra = { [selector.name]: ref };
  const { equals, others } = splitBranches(branches);
  const plural = selector.how === "cardinal" || selector.how === "ordinal";
  // Keys of a selector with digit options match the digits it shows, as text.
  const textual = plural && selector.digits && Array.isReadonlyArrayNonEmpty(equals);
  const digitsName = textual ? `__d${counters.next++}` : "";
  const digits = textual
    ? digitsName
    : `${scope.support}.digits(${ref}, ${pluralStyleCode(selector)})`;
  const digitsBinding = textual
    ? `let ${digitsName} = ${scope.support}.digits(${ref}, ${pluralStyleCode(selector)})\n`
    : "";
  const categories = Array.flatMap(others, ({ world, tree }) =>
    World.$is("Category")(world) ? [{ category: world.category, tree }] : [],
  );
  const rest =
    plural && categories.length > 1
      ? `switch ${scope.support}.category(${digits}, ordinal: ${selector.how === "ordinal"}, ${formatExpr(scope)}) {\n${Array.join(
          Array.map(categories, ({ category, tree }) =>
            category === "other"
              ? `default:\n${indent(sub(tree, extra))}`
              : `case ${swiftString(category)}:\n${indent(sub(tree, extra))}`,
          ),
          "\n",
        )}\n}`
      : Option.match(Array.last(others), {
          onNone: () => 'return ""',
          onSome: (other) => sub(other.tree, extra),
        });
  const chain = Array.reduceRight(
    equals,
    rest,
    (acc, { key, tree }) =>
      `if ${textual ? `${digitsName} == ${swiftString(key)}` : `${ref} == ${numberLiteral(key)}`} {\n${indent(
        sub(tree, extra),
      )}\n} else {\n${indent(acc)}\n}`,
  );
  return `${binding}${digitsBinding}${chain}`;
};
