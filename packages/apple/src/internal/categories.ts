// CLDR's plural rules as Swift, for the selection the accessor decides.
import {
  type Condition,
  type Relation,
  type Rule,
  rulesOf,
} from "@thomasfosterau/effect-l10n/compiler/internal/native";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { indent, swiftString } from "./swift";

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
