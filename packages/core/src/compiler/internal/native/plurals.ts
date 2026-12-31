// CLDR plural rules: an accessor decides ordinal selection, and selection on
// the digits a number shows, with these rather than its platform's own
// plural rules, which read only an integer count.
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as String from "effect/String";
import { cardinal, ordinal } from "./cldr";

/** A plural operand: `n` is the absolute value, the rest are integers. */
export type Operand = "n" | "i" | "v" | "w" | "f" | "t" | "c" | "e";

/** One relation, such as `n % 100 != 11..13`. */
export interface Relation {
  readonly operand: Operand;
  readonly modulo: Option.Option<number>;
  readonly negated: boolean;
  readonly values: ReadonlyArray<number>;
  readonly ranges: ReadonlyArray<readonly [number, number]>;
}

/** A condition: relations joined by `and`, those joined by `or`. */
export type Condition = ReadonlyArray<ReadonlyArray<Relation>>;

/** A category's rule. */
export interface Rule {
  readonly category: string;
  readonly condition: Condition;
}

const relationPattern =
  /^([nivwftce])(?:\s*%\s*(\d+))?\s*(!=|=)\s*(\d+(?:\.\.\d+)?(?:,\d+(?:\.\.\d+)?)*)$/;

const operandNames: ReadonlyArray<Operand> = ["n", "i", "v", "w", "f", "t", "c", "e"];

const parseRelation = (text: string): Option.Option<Relation> =>
  Option.flatMap(Option.fromNullishOr(relationPattern.exec(text.trim())), (match) => {
    const items = String.split(match[4] ?? "", ",");
    const bounds = Array.map(items, (item) => Array.map(String.split(item, ".."), Number));
    return Option.map(
      Array.findFirst(operandNames, (operandName) => operandName === match[1]),
      (operand): Relation => ({
        operand,
        modulo: Option.map(Option.fromUndefinedOr(match[2]), Number),
        negated: match[3] === "!=",
        values: Array.flatMap(bounds, (bound) => (bound.length === 1 ? bound : [])),
        ranges: Array.flatMap(bounds, ([low, high]) =>
          high === undefined || low === undefined ? [] : [[low, high] as const],
        ),
      }),
    );
  });

/** A rule's condition, without its samples; none if it doesn't parse. */
export const parseCondition = (text: string): Option.Option<Condition> =>
  Option.all(
    Array.map(String.split(String.trim(String.split(text, "@")[0] ?? ""), " or "), (and) =>
      Option.all(Array.map(String.split(and, " and "), parseRelation)),
    ),
  );

/** The CLDR locale whose rules a locale uses: its own, else its nearest parent's. */
const rulesLocale = (
  table: Record.ReadonlyRecord<string, Record.ReadonlyRecord<string, string>>,
  locale: string,
): Option.Option<Record.ReadonlyRecord<string, string>> => {
  const subtags = String.split(locale.replaceAll("_", "-"), "-");
  return Array.findFirst(
    Array.map(Array.reverse(Array.range(1, subtags.length)), (count) =>
      Array.join(Array.take(subtags, count), "-"),
    ),
    (tag) => Record.get(table, tag),
  );
};

/** A locale's rules of a type, `other` left out: it is what none match. */
export const rulesOf = (locale: string, type: "cardinal" | "ordinal"): ReadonlyArray<Rule> =>
  Option.match(rulesLocale(type === "ordinal" ? ordinal : cardinal, locale), {
    onNone: () => [],
    onSome: (rules) =>
      Array.flatMap(Record.toEntries(rules), ([category, text]) =>
        Array.fromOption(
          Option.map(parseCondition(text), (condition) => ({ category, condition })),
        ),
      ),
  });

/** Plural operands, as UTS #35 defines them. */
export type Operands = { readonly [O in Operand]: number };

const digitsPattern = /^-?(\d+)(?:\.(\d+))?$/;

/** The operands of a number's digits, as shown without grouping (`-1.50`). */
export const operandsOf = (digits: string): Option.Option<Operands> =>
  Option.map(Option.fromNullishOr(digitsPattern.exec(digits)), (match): Operands => {
    const integer = match[1] ?? "0";
    const fraction = match[2] ?? "";
    const trimmed = fraction.replace(/0+$/, "");
    return {
      n: Math.abs(Number(digits)),
      i: Number(integer),
      v: fraction.length,
      w: trimmed.length,
      f: Number(fraction === "" ? "0" : fraction),
      t: Number(trimmed === "" ? "0" : trimmed),
      c: 0,
      e: 0,
    };
  });

const holds = (relation: Relation, operands: Operands): boolean => {
  const raw = operands[relation.operand];
  const match = Option.match(relation.modulo, { onNone: () => raw, onSome: (size) => raw % size });
  const found =
    Array.contains(relation.values, match) ||
    (Number.isInteger(match) &&
      Array.some(relation.ranges, ([low, high]) => match >= low && match <= high));
  return found !== relation.negated;
};

/** The category rules give operands: the first whose condition holds, else `other`. */
export const select = (rules: ReadonlyArray<Rule>, operands: Operands): string =>
  Option.getOrElse(
    Option.map(
      Array.findFirst(rules, (rule) =>
        Array.some(rule.condition, (and) =>
          Array.every(and, (relation) => holds(relation, operands)),
        ),
      ),
      (rule) => rule.category,
    ),
    () => "other",
  );
