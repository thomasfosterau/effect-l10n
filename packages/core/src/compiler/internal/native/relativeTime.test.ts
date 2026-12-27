import { assert, describe, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { operandsOf, rulesOf, select } from "./plurals";
import { placeholder, relativeTime, type RelativeTime, Style, Unit } from "./relativeTime";

const locales = ["en", "de", "ar", "pl", "ja", "es", "he", "cy", "lt", "pt-PT"];
const numbers = [0, 0.5, 1, 1.5, 2, 3, 5, 11, 21, 22, 100, 1234, 1_000_000];

/** The text a generated accessor gives, by the rules it is generated with. */
const text = (locale: string, n: number, { past, future, named }: RelativeTime): string => {
  const name = Arr.findFirst(named, ([each]) => each === n);
  if (Option.isSome(name)) return name.value[1];
  const category = Option.match(operandsOf(String(Math.abs(n))), {
    onNone: () => "other",
    onSome: (operands) => select(rulesOf(locale, "cardinal"), operands),
  });
  const patterns = n < 0 || Object.is(n, -0) ? past : future;
  return (patterns[category] ?? patterns["other"] ?? "").replace(
    placeholder,
    new Intl.NumberFormat(locale).format(Math.abs(n)),
  );
};

describe("relativeTime", () => {
  it.each(locales)("gives the patterns Intl.RelativeTimeFormat uses in %s", (locale) => {
    const cases = Arr.flatMap(Unit.literals, (unit) =>
      Arr.flatMap(Style.literals, (style) =>
        Arr.map(["always", "auto"] as const, (numeric) => ({ unit, style, numeric })),
      ),
    );
    const differ = Arr.flatMap(cases, ({ unit, style, numeric }) => {
      const patterns = relativeTime(locale, unit, style, numeric);
      const format = new Intl.RelativeTimeFormat(locale, { style, numeric });
      return Arr.filter(
        Arr.map([...numbers, ...Arr.map(numbers, (n) => -n)], (n) => ({
          n,
          unit,
          style,
          numeric,
          actual: text(locale, n, patterns),
          expected: format.format(n, unit),
        })),
        ({ actual, expected }) => actual !== expected,
      );
    });
    assert.deepStrictEqual(differ, []);
  });
});
