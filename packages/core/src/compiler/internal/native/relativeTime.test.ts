import { assert, describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import { operandsOf, rulesOf, select } from "./plurals";
import { placeholder, relativeTime, type RelativeTime, Style, Unit } from "./relativeTime";

const locales = ["en", "de", "ar", "pl", "ja", "es", "he", "cy", "lt", "pt-PT"];
const numbers = [0, 0.5, 1, 1.5, 2, 3, 5, 11, 21, 22, 100, 1234, 1_000_000];

/** The text a generated accessor gives, by the rules it is generated with. */
const text = (locale: string, count: number, { past, future, named }: RelativeTime): string => {
  const name = Array.findFirst(named, ([each]) => each === count);
  if (Option.isSome(name)) return name.value[1];
  const category = Option.match(operandsOf(String(Math.abs(count))), {
    onNone: () => "other",
    onSome: (operands) => select(rulesOf(locale, "cardinal"), operands),
  });
  const patterns = count < 0 || Object.is(count, -0) ? past : future;
  return (patterns[category] ?? patterns["other"] ?? "").replace(
    placeholder,
    new Intl.NumberFormat(locale).format(Math.abs(count)),
  );
};

describe("relativeTime", () => {
  it.each(locales)("gives the patterns Intl.RelativeTimeFormat uses in %s", (locale) => {
    const cases = Array.flatMap(Unit.literals, (unit) =>
      Array.flatMap(Style.literals, (style) =>
        Array.map(["always", "auto"] as const, (numeric) => ({ unit, style, numeric })),
      ),
    );
    const differ = Array.flatMap(cases, ({ unit, style, numeric }) => {
      const patterns = relativeTime(locale, unit, style, numeric);
      const format = new Intl.RelativeTimeFormat(locale, { style, numeric });
      return Array.filter(
        Array.map([...numbers, ...Array.map(numbers, (count) => -count)], (count) => ({
          n: count,
          unit,
          style,
          numeric,
          actual: text(locale, count, patterns),
          expected: format.format(count, unit),
        })),
        ({ actual, expected }) => actual !== expected,
      );
    });
    assert.deepStrictEqual(differ, []);
  });
});
