// CLDR's lists as patterns, read from `Intl` when the accessor is generated.
// A platform's own list formatter follows its CLDR, which differs in some
// regions, such as `en-AU`'s last comma on Apple's.
import * as Array from "effect/Array";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";

export const Type = Schema.Literals(["conjunction", "disjunction", "unit"]);
export type Type = typeof Type.Type;

export const Style = Schema.Literals(["long", "short", "narrow"]);
export type Style = typeof Style.Type;

/** The text before a list's last item, and after it. */
export type Last = readonly [before: string, after: string];

/** How a list ends: with two items, or with more. */
export interface Ending {
  readonly pair: Last;
  readonly end: Last;
}

export interface ListPatterns extends Ending {
  /** Between the first two items of three or more. */
  readonly start: string;
  /** Between the items after them, up to the last. */
  readonly middle: string;
  /** How the list ends instead when its last item matches a regular expression. */
  readonly special: ReadonlyArray<Ending & { readonly matches: string }>;
}

interface Rule {
  readonly matches: string;
  /** An item that matches. */
  readonly sample: string;
}

/** An item no rule matches, and those that change the word before them, as ICU has them. */
const rules: Record.ReadonlyRecord<
  string,
  { readonly plain: string; readonly special: ReadonlyArray<Rule> }
> = {
  es: {
    plain: "a",
    special: [
      { matches: "^([iI]|[hH][iI](?![aAeE]))", sample: "i" },
      { matches: "^([oO8]|[hH][oO]|11(?![^ ]))", sample: "o" },
    ],
  },
  he: { plain: "א", special: [{ matches: "^\\P{Script=Hebrew}", sample: "a" }] },
};

/** How a locale joins a list, as `Intl.ListFormat` does. */
export const listPatterns = (locale: string, type: Type, style: Style): ListPatterns => {
  const format = new Intl.ListFormat(locale, { type, style });
  const { plain, special } = rules[new Intl.Locale(locale).language] ?? { plain: "a", special: [] };
  /** The text after each of a list's items. */
  const after = (items: ReadonlyArray<string>): ReadonlyArray<string> =>
    Array.reduce(format.formatToParts(items), Array.empty<string>(), (texts, part) =>
      part.type === "element"
        ? [...texts, ""]
        : [...Array.dropRight(texts, 1), `${texts.at(-1) ?? ""}${part.value}`],
    );
  const last = (items: ReadonlyArray<string>): Last => {
    const texts = after(items);
    return [texts.at(-2) ?? "", texts.at(-1) ?? ""];
  };
  const ending = (item: string): Ending => ({
    pair: last([plain, item]),
    end: last([plain, plain, plain, item]),
  });
  const usual = ending(plain);
  const [start = "", middle = ""] = after([plain, plain, plain, plain]);
  return {
    ...usual,
    start,
    middle,
    special: Array.filter(
      Array.map(special, ({ matches, sample }) => ({ matches, ...ending(sample) })),
      ({ pair, end }) => pair[0] !== usual.pair[0] || end[0] !== usual.end[0],
    ),
  };
};
