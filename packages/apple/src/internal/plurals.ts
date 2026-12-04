// CLDR plural rules as Swift: the accessor decides ordinal selection, and
// selection on the digits a number shows, with these rather than Apple's
// plural rules, which read only an integer count.
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import * as Str from "effect/String";
import { cardinal, ordinal } from "./cldr";
import { indent, swiftString } from "./swift";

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
    const items = Str.split(match[4] ?? "", ",");
    const bounds = Arr.map(items, (item) => Arr.map(Str.split(item, ".."), Number));
    return Option.map(
      Arr.findFirst(operandNames, (o) => o === match[1]),
      (operand): Relation => ({
        operand,
        modulo: Option.map(Option.fromUndefinedOr(match[2]), Number),
        negated: match[3] === "!=",
        values: Arr.flatMap(bounds, (b) => (b.length === 1 ? b : [])),
        ranges: Arr.flatMap(bounds, ([low, high]) =>
          high === undefined || low === undefined ? [] : [[low, high] as const],
        ),
      }),
    );
  });

/** A rule's condition, without its samples; none if it doesn't parse. */
export const parseCondition = (text: string): Option.Option<Condition> =>
  Option.all(
    Arr.map(Str.split(Str.trim(Str.split(text, "@")[0] ?? ""), " or "), (and) =>
      Option.all(Arr.map(Str.split(and, " and "), parseRelation)),
    ),
  );

/** The CLDR locale whose rules a locale uses: its own, else its nearest parent's. */
const rulesLocale = (
  table: R.ReadonlyRecord<string, R.ReadonlyRecord<string, string>>,
  locale: string,
): Option.Option<R.ReadonlyRecord<string, string>> => {
  const subtags = Str.split(locale.replaceAll("_", "-"), "-");
  return Arr.findFirst(
    Arr.map(Arr.reverse(Arr.range(1, subtags.length)), (n) => Arr.join(Arr.take(subtags, n), "-")),
    (tag) => R.get(table, tag),
  );
};

/** A locale's rules of a type, `other` left out: it is what none match. */
export const rulesOf = (locale: string, type: "cardinal" | "ordinal"): ReadonlyArray<Rule> =>
  Option.match(rulesLocale(type === "ordinal" ? ordinal : cardinal, locale), {
    onNone: () => [],
    onSome: (rules) =>
      Arr.flatMap(R.toEntries(rules), ([category, text]) =>
        Arr.fromOption(Option.map(parseCondition(text), (condition) => ({ category, condition }))),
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
  const x = Option.match(relation.modulo, { onNone: () => raw, onSome: (m) => raw % m });
  const found =
    Arr.contains(relation.values, x) ||
    (Number.isInteger(x) && Arr.some(relation.ranges, ([low, high]) => x >= low && x <= high));
  return found !== relation.negated;
};

/** The category rules give operands: the first whose condition holds, else `other`. */
export const select = (rules: ReadonlyArray<Rule>, operands: Operands): string =>
  Option.getOrElse(
    Option.map(
      Arr.findFirst(rules, (rule) =>
        Arr.some(rule.condition, (and) => Arr.every(and, (r) => holds(r, operands))),
      ),
      (rule) => rule.category,
    ),
    () => "other",
  );

const swiftRelation = (relation: Relation): string => {
  const operand = `o.${relation.operand}`;
  const x = Option.match(relation.modulo, {
    onNone: () => operand,
    onSome: (m) =>
      relation.operand === "n"
        ? `${operand}.truncatingRemainder(dividingBy: ${m})`
        : `${operand} % ${m}`,
  });
  const values = Arr.map(relation.values, String);
  const ranges = Arr.map(relation.ranges, ([low, high]) => `${low}...${high}`);
  return `${relation.negated ? "!" : ""}matches(${x}, [${Arr.join(values, ", ")}], [${Arr.join(ranges, ", ")}])`;
};

/** A condition as a Swift expression over operands `o`. */
const swiftCondition = (condition: Condition): string =>
  Arr.join(
    Arr.map(condition, (and) => {
      const joined = Arr.join(Arr.map(and, swiftRelation), " && ");
      return condition.length > 1 && and.length > 1 ? `(${joined})` : joined;
    }),
    " || ",
  );

const swiftRules = (rules: ReadonlyArray<Rule>): string =>
  Arr.join(
    Arr.map(rules, (rule) => `if ${swiftCondition(rule.condition)} { return "${rule.category}" }`),
    "\n",
  );

/**
 * The support enum's `category(_:ordinal:_:)`: each locale's cardinal and
 * ordinal rules over the operands of a number's digits.
 */
export const categorySource = (locales: ReadonlyArray<string>): string => {
  const cases = Arr.flatMap(["cardinal", "ordinal"] as const, (type) =>
    Arr.flatMap(locales, (locale) => {
      const rules = rulesOf(locale, type);
      return Arr.isReadonlyArrayEmpty(rules)
        ? []
        : [{ pattern: `(${type === "ordinal"}, ${swiftString(locale)})`, code: swiftRules(rules) }];
    }),
  );
  const grouped = Arr.map(Arr.dedupe(Arr.map(cases, (c) => c.code)), (code) => ({
    patterns: Arr.flatMap(cases, (c) => (c.code === code ? [c.pattern] : [])),
    code,
  }));
  const body = Arr.isReadonlyArrayEmpty(grouped)
    ? `return "other"`
    : `guard let o = operands(digits) else { return "other" }
switch (ordinal, localization) {
${Arr.join(
  Arr.map(grouped, (g) => `case ${Arr.join(g.patterns, ", ")}:\n${indent(g.code, "  ")}`),
  "\n",
)}
default:
  break
}
return "other"`;
  return `/** The plural category of a number's digits in \`localization\`, by its CLDR rules. */
static func category(_ digits: String, ordinal: Bool, _ localization: String) -> String {
${indent(body, "  ")}
}`;
};
