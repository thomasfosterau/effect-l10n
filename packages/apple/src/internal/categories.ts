// CLDR's plural rules as Swift, for the selection the accessor decides.
import {
  type Condition,
  type Relation,
  type Rule,
  rulesOf,
} from "@thomasfosterau/effect-l10n/compiler/internal/native";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import { indent, swiftString } from "./swift";

const swiftRelation = (relation: Relation): string => {
  const operand = `o.${relation.operand}`;
  const match = Option.match(relation.modulo, {
    onNone: () => operand,
    onSome: (size) =>
      relation.operand === "n"
        ? `${operand}.truncatingRemainder(dividingBy: ${size})`
        : `${operand} % ${size}`,
  });
  const values = Array.map(relation.values, String);
  const ranges = Array.map(relation.ranges, ([low, high]) => `${low}...${high}`);
  return `${relation.negated ? "!" : ""}matches(${match}, [${Array.join(values, ", ")}], [${Array.join(ranges, ", ")}])`;
};

/** A condition as a Swift expression over operands `o`. */
const swiftCondition = (condition: Condition): string =>
  Array.join(
    Array.map(condition, (and) => {
      const joined = Array.join(Array.map(and, swiftRelation), " && ");
      return condition.length > 1 && and.length > 1 ? `(${joined})` : joined;
    }),
    " || ",
  );

const swiftRules = (rules: ReadonlyArray<Rule>): string =>
  Array.join(
    Array.map(
      rules,
      (rule) => `if ${swiftCondition(rule.condition)} { return "${rule.category}" }`,
    ),
    "\n",
  );

/**
 * The support enum's `category(_:ordinal:_:)`: each locale's cardinal and
 * ordinal rules over the operands of a number's digits.
 */
export const categorySource = (locales: ReadonlyArray<string>): string => {
  const cases = Array.flatMap(["cardinal", "ordinal"] as const, (type) =>
    Array.flatMap(locales, (locale) => {
      const rules = rulesOf(locale, type);
      return Array.isReadonlyArrayEmpty(rules)
        ? []
        : [{ pattern: `(${type === "ordinal"}, ${swiftString(locale)})`, code: swiftRules(rules) }];
    }),
  );
  const grouped = Array.map(Array.dedupe(Array.map(cases, (current) => current.code)), (code) => ({
    patterns: Array.flatMap(cases, (current) => (current.code === code ? [current.pattern] : [])),
    code,
  }));
  const body = Array.isReadonlyArrayEmpty(grouped)
    ? `return "other"`
    : `guard let o = operands(digits) else { return "other" }
switch (ordinal, localization) {
${Array.join(
  Array.map(
    grouped,
    (group) => `case ${Array.join(group.patterns, ", ")}:\n${indent(group.code, "  ")}`,
  ),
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
