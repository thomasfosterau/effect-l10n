// The Kotlin for Compose Multiplatform's accessors, where it differs from
// Android's: no ICU, `java.time` or BigDecimal, but each locale's patterns.
import {
  resolvedOf,
  type Types,
  type Value,
} from "@thomasfosterau/effect-l10n/compiler/internal/native";
import * as Array from "effect/Array";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import {
  type DatePattern,
  datePattern,
  Format,
  formatOf,
  plain,
  type NumberPattern,
  numberPattern,
  type Signs,
} from "./formats";
import {
  callCode,
  indent,
  kotlinString,
  localizationCode,
  type Platform,
  roundingModes,
  type Scope,
  styleCode,
} from "./kotlin";

/** The support code's rounding modes for `Intl`'s, which it has all of. */
export const composeRoundingModes: Record.ReadonlyRecord<string, string> = {
  ...roundingModes,
  halfCeil: "HALF_CEILING",
  halfFloor: "HALF_FLOOR",
};

/** Every way the project formats a value, in a fixed order, which names each. */
export type Formats = ReadonlyArray<Format>;

const nameOf = (format: Format, index: number): string =>
  `${Predicate.isTagged(format, "Number") ? "number" : "date"}${index}`;

/** Compose's: patterns for each locale, kotlinx-datetime and generated resources. */
export const composePlatform = (formats: Formats, table: string): Platform => {
  /** The property that has a format, which `formats` has for every value shown. */
  const propertyOf = (format: Format): string => {
    const index = formats.findIndex((each) => Equal.equals(each, format));
    return `${table}.${nameOf(format, index)}`;
  };
  const formatCode = (types: Types, value: Value): string =>
    propertyOf(Option.getOrElse(formatOf(types, value), () => plain));
  return {
    milliseconds: "toEpochMilliseconds()",
    rounding: (scope, mode) =>
      `${scope.support}.Rounding.${composeRoundingModes[mode] ?? "HALF_UP"}`,
    increment: (text) => `${Number(text.replace(".", ""))}`,
    subject: (_, text) => text,
    // Common Kotlin can't normalise text, so a key is written both ways.
    key: (text) =>
      Array.join(
        Array.map(Array.dedupe([text.normalize("NFC"), text.normalize("NFD")]), kotlinString),
        ", ",
      ),
    text: (scope, id, args) => callCode(`${scope.support}.Text`, [id, ...args]),
    number: (scope, value, number) =>
      callCode(`${scope.support}.number`, [
        number,
        formatCode(scope.types, value),
        localizationCode(scope),
      ]),
    date: (scope, call, instant, zone) =>
      callCode(`${scope.support}.date`, [
        instant,
        formatCode(scope.types, call),
        zone,
        localizationCode(scope),
      ]),
    relativeTime: () => [`format = ${propertyOf(plain)}`],
  };
};

const named = (name: string, value: string): string => `${name} = ${kotlinString(value)}`;

const signsCode = (signs: Signs): string =>
  callCode("Signs", [
    kotlinString(signs.positive),
    kotlinString(signs.negative),
    ...(signs.zero === signs.positive ? [] : [named("zero", signs.zero)]),
    ...(signs.negativeZero === signs.negative ? [] : [named("negativeZero", signs.negativeZero)]),
  ]);

const latinDigits = "0123456789";

const numberPatternCode = (pattern: NumberPattern): string =>
  callCode("NumberPattern", [
    callCode(
      "mapOf",
      Array.map(
        Record.toEntries(pattern.signs),
        ([category, signs]) => `${kotlinString(category)} to ${signsCode(signs)}`,
      ),
    ),
    kotlinString(pattern.decimal),
    kotlinString(pattern.group),
    ...(pattern.digits === latinDigits ? [] : [named("digits", pattern.digits)]),
    ...(pattern.notANumber === "NaN" ? [] : [named("notANumber", pattern.notANumber)]),
    ...(pattern.groupSize === 3 ? [] : [`groupSize = ${pattern.groupSize}`]),
    ...(pattern.groupedFrom === 4 ? [] : [`groupedFrom = ${pattern.groupedFrom}`]),
  ]);

const datePatternCode = (pattern: DatePattern): string => {
  const names = (name: string, all: ReadonlyArray<string>) =>
    Array.isReadonlyArrayEmpty(all) ? [] : [named(name, Array.join(all, "|"))];
  return callCode("DatePattern", [
    kotlinString(pattern.pattern),
    ...names("months", pattern.months),
    ...names("weekdays", pattern.weekdays),
    ...names("periods", pattern.periods),
    ...(pattern.digits === latinDigits ? [] : [named("digits", pattern.digits)]),
    ...(pattern.yearsAhead === 0 ? [] : [`yearsAhead = ${pattern.yearsAhead}`]),
  ]);
};

const byLocale = (
  locales: ReadonlyArray<string>,
  code: (locale: string) => Option.Option<string>,
): string =>
  `mapOf(\n${Array.join(
    Array.flatMap(locales, (locale) =>
      Option.toArray(
        Option.map(code(locale), (pattern) => `    ${kotlinString(locale)} to ${pattern},\n`),
      ),
    ),
    "",
  )})`;

/** The object that has each format in every locale, each made when it is first used. */
export const formatsSource = (
  name: string,
  table: string,
  formats: Formats,
  locales: ReadonlyArray<string>,
  scope: Pick<Scope, "platform" | "support">,
): string => {
  const properties = Array.map(formats, (format, index) =>
    Format.$match(format, {
      Number: (number) =>
        `val ${nameOf(format, index)}: NumberFormat by lazy {\n${indent(
          callCode("NumberFormat", [
            styleCode(
              scope,
              // The patterns have the signs.
              Option.map(resolvedOf(number.options), (resolved) => ({
                ...resolved,
                signDisplay: "auto" as const,
              })),
            ),
            ...(number.options.style === "percent" ? ["shift = 2"] : []),
            `patterns = ${byLocale(locales, (locale) =>
              Option.some(numberPatternCode(numberPattern(locale, number))),
            )}`,
          ]),
        )}\n}`,
      Date: (date) =>
        `val ${nameOf(format, index)}: Map<String, DatePattern> by lazy {\n${indent(
          byLocale(locales, (locale) =>
            Option.map(
              // What `check` reports is still written, in the Gregorian calendar.
              Option.orElse(datePattern(locale, date), () =>
                datePattern(locale, {
                  ...date,
                  skeleton: date.skeleton.replaceAll("z", ""),
                  calendar: "gregory",
                }),
              ),
              datePatternCode,
            ),
          ),
        )}\n}`,
    }),
  );
  return `/** How each language writes \`${name}\`'s numbers and dates. */
internal object ${table} {
${indent(Array.join(properties, "\n\n"))}
}`;
};
