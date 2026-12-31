import { assert, describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import { listPatterns, type ListPatterns, Style, Type } from "./listPatterns";

const locales = [
  "en",
  "en-AU",
  "de",
  "ar",
  "pl",
  "ja",
  "zh-Hant",
  "th",
  "ur",
  "pt-PT",
  // Words that depend on the last item.
  "es",
  "es-MX",
  "he",
  // Text after the last item.
  "mi",
  "mn",
  "ti",
];

const lasts = [
  "a",
  "i",
  "Iker",
  "hi",
  "Hiba",
  "hielo",
  "o",
  "Ola",
  "ho",
  "8",
  "80",
  "11",
  "11 b",
  "110",
  "y",
  "í",
  "ó",
  "א",
  "123",
  "سارة",
  "",
  "{0}",
];

const lists: ReadonlyArray<ReadonlyArray<string>> = [
  [],
  ...Array.flatMap(lasts, (last) => [
    [last],
    ["a", last],
    ["a", "b", last],
    ["a", "b", "c", last],
    ["a", "b", "c", "d", last],
  ]),
];

/** The text a generated accessor gives. */
const text = (items: ReadonlyArray<string>, patterns: ListPatterns): string => {
  const last = items.at(-1) ?? "";
  if (items.length < 2) return last;
  const { pair, end } = Option.getOrElse(
    Array.findFirst(patterns.special, ({ matches }) => new RegExp(matches, "u").test(last)),
    () => patterns,
  );
  const [before, after] = items.length === 2 ? pair : end;
  const [first = "", ...middle] = Array.dropRight(items, 1);
  const rest = Array.map(
    middle,
    (item, index) => `${index === 0 ? patterns.start : patterns.middle}${item}`,
  );
  return `${first}${Array.join(rest, "")}${before}${last}${after}`;
};

describe("listPatterns", () => {
  it.each(locales)("joins lists as Intl.ListFormat does in %s", (locale) => {
    const differ = Array.flatMap(
      Array.cartesian(Type.literals, Style.literals),
      ([type, style]) => {
        const patterns = listPatterns(locale, type, style);
        const format = new Intl.ListFormat(locale, { type, style });
        return Array.filter(
          Array.map(lists, (items) => ({
            type,
            style,
            actual: text(items, patterns),
            expected: format.format(items),
          })),
          ({ actual, expected }) => actual !== expected,
        );
      },
    );
    assert.deepStrictEqual(differ, []);
  });
});
