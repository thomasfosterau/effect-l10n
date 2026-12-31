// CLDR's relative times as patterns, read from `Intl` when the accessor is
// generated. The platforms' own formatters lack fractions or quarters, so
// the accessor fills these in instead.
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";

export const Unit = Schema.Literals([
  "year",
  "quarter",
  "month",
  "week",
  "day",
  "hour",
  "minute",
  "second",
]);
export type Unit = typeof Unit.Type;

export const Style = Schema.Literals(["long", "short", "narrow"]);
export type Style = typeof Style.Type;

/** What a pattern has in place of the number. */
export const placeholder = "{0}";

/** Patterns by plural category, those that differ from `other` and itself. */
export type Patterns = Record.ReadonlyRecord<string, string>;

export interface RelativeTime {
  readonly past: Patterns;
  readonly future: Patterns;
  /** The numbers with a name of their own, such as `-1` for "yesterday". */
  readonly named: ReadonlyArray<readonly [number, string]>;
}

// Between them these have every category of every locale's rules.
const samples = [...Array.range(0, 200), 0.1, 0.5, 1.1, 1.5, 1_000, 100_000, 1_000_000];

/** Whether a part is of the number, which only those say the unit of. */
const isDigits = (part: Intl.RelativeTimeFormatPart): boolean =>
  Predicate.hasProperty(part, "unit");

/** Each number's text with the digits replaced by the placeholder. */
const patternOf = (format: Intl.RelativeTimeFormat, count: number, unit: Unit): string => {
  const parts = format.formatToParts(count, unit);
  return Array.join(
    Array.map(parts, (part, index) => {
      if (!isDigits(part)) return part.value;
      const before = parts[index - 1];
      return before !== undefined && isDigits(before) ? "" : placeholder;
    }),
    "",
  );
};

/** How a locale writes a number of units from now, as `Intl.RelativeTimeFormat` does. */
export const relativeTime = (
  locale: string,
  unit: Unit,
  style: Style,
  numeric: "always" | "auto",
): RelativeTime => {
  const always = new Intl.RelativeTimeFormat(locale, { style });
  const rules = new Intl.PluralRules(locale);
  const sampled = Array.flatMap(rules.resolvedOptions().pluralCategories, (category) =>
    Option.toArray(
      Option.map(
        Array.findFirst(samples, (sample) => rules.select(sample) === category),
        (count) => [category, count] as const,
      ),
    ),
  );
  const patterns = (sign: 1 | -1): Patterns => {
    const all = Record.fromEntries(
      Array.map(
        sampled,
        ([category, count]) => [category, patternOf(always, sign * count, unit)] as const,
      ),
    );
    return Record.filter(
      all,
      (pattern, category) => category === "other" || pattern !== all["other"],
    );
  };
  const auto = new Intl.RelativeTimeFormat(locale, { style, numeric: "auto" });
  return {
    past: patterns(-1),
    future: patterns(1),
    named:
      numeric === "always"
        ? []
        : Array.flatMap([-2, -1, 0, 1, 2], (count) => {
            const parts = auto.formatToParts(count, unit);
            return Array.some(parts, isDigits)
              ? []
              : [
                  [
                    count,
                    Array.join(
                      Array.map(parts, (part) => part.value),
                      "",
                    ),
                  ] as const,
                ];
          }),
  };
};
