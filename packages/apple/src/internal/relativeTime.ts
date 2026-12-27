// CLDR's relative times as patterns, read from `Intl` when the accessor is
// generated. Foundation's `RelativeDateTimeFormatter` takes only whole
// numbers and has no quarters, so the accessor fills these in instead.
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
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
export type Patterns = R.ReadonlyRecord<string, string>;

export interface RelativeTime {
  readonly past: Patterns;
  readonly future: Patterns;
  /** The numbers with a name of their own, such as `-1` for "yesterday". */
  readonly named: ReadonlyArray<readonly [number, string]>;
}

// Between them these have every category of every locale's rules.
const samples = [...Arr.range(0, 200), 0.1, 0.5, 1.1, 1.5, 1_000, 100_000, 1_000_000];

/** Whether a part is of the number, which only those say the unit of. */
const isDigits = (part: Intl.RelativeTimeFormatPart): boolean => P.hasProperty(part, "unit");

/** Each number's text with the digits replaced by the placeholder. */
const patternOf = (format: Intl.RelativeTimeFormat, n: number, unit: Unit): string => {
  const parts = format.formatToParts(n, unit);
  return Arr.join(
    Arr.map(parts, (part, i) => {
      if (!isDigits(part)) return part.value;
      const before = parts[i - 1];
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
  const sampled = Arr.flatMap(rules.resolvedOptions().pluralCategories, (category) =>
    Option.toArray(
      Option.map(
        Arr.findFirst(samples, (n) => rules.select(n) === category),
        (n) => [category, n] as const,
      ),
    ),
  );
  const patterns = (sign: 1 | -1): Patterns => {
    const all = R.fromEntries(
      Arr.map(sampled, ([category, n]) => [category, patternOf(always, sign * n, unit)] as const),
    );
    return R.filter(all, (pattern, category) => category === "other" || pattern !== all["other"]);
  };
  const auto = new Intl.RelativeTimeFormat(locale, { style, numeric: "auto" });
  return {
    past: patterns(-1),
    future: patterns(1),
    named:
      numeric === "always"
        ? []
        : Arr.flatMap([-2, -1, 0, 1, 2], (n) => {
            const parts = auto.formatToParts(n, unit);
            return Arr.some(parts, isDigits)
              ? []
              : [
                  [
                    n,
                    Arr.join(
                      Arr.map(parts, (part) => part.value),
                      "",
                    ),
                  ] as const,
                ];
          }),
  };
};
