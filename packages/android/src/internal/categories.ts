// CLDR's plural rules as Kotlin, which choose every plural category: the
// platform's own read the device's language, not the resources'.
import {
  type Condition,
  type Relation,
  type Rule,
  rulesOf,
} from "@thomasfosterau/effect-l10n/compiler/internal/native";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import { indent, kotlinString } from "./kotlin";

/** A relation: `n % 100 in 11..13`. `n` is a `Double` in no range unless it is whole. */
const relationCode = ({ operand, modulo, negated, values, ranges }: Relation): string => {
  const real = operand === "n";
  const text = `o.${operand}${Option.match(modulo, {
    onNone: () => "",
    onSome: (size) => ` % ${size}${real ? ".0" : ""}`,
  })}`;
  const args = [
    ...Array.map(values, (value) => `${value}L..${value}L`),
    ...Array.map(ranges, ([low, high]) => `${low}L..${high}L`),
  ];
  return `${negated ? "!" : ""}matches(${Array.join([text, ...args], ", ")})`;
};

const conditionCode = (condition: Condition): string =>
  Array.join(
    Array.map(condition, (and) => Array.join(Array.map(and, relationCode), " && ")),
    " || ",
  );

const rulesCode = (rules: ReadonlyArray<Rule>): string =>
  `when {\n${Array.join(
    Array.map(rules, (rule) => `    ${conditionCode(rule.condition)} -> "${rule.category}"\n`),
    "",
  )}    else -> "other"\n}`;

/** A `when` over the localization, the locales whose code is the same together. */
const byLocalization = (
  codes: Record.ReadonlyRecord<string, string>,
  otherwise: string,
): string => {
  const distinct = Array.filter(Array.dedupe(Record.values(codes)), (code) => code !== otherwise);
  return Array.isReadonlyArrayEmpty(distinct)
    ? otherwise
    : `when (localization) {\n${Array.join(
        Array.map(distinct, (code) => {
          const locales = Array.filter(Record.keys(codes), (locale) => codes[locale] === code);
          return `    ${Array.join(Array.map(locales, kotlinString), ", ")} -> ${indent(code).trimStart()}\n`;
        }),
        "",
      )}    else -> ${otherwise}\n}`;
};

const functionCode = (type: "cardinal" | "ordinal", locales: ReadonlyArray<string>): string => {
  const codes = Record.fromEntries(
    Array.map(locales, (locale) => {
      const rules = rulesOf(locale, type);
      return [locale, Array.isReadonlyArrayEmpty(rules) ? '"other"' : rulesCode(rules)] as const;
    }),
  );
  const body = byLocalization(codes, '"other"');
  const doc = `/** The ${type} plural category of a number's digits in a localization. */\n`;
  // Only a localization with rules reads the operands.
  return body === '"other"'
    ? `${doc}@Suppress("UNUSED_PARAMETER", "unused")\nfun ${type}(digits: String, localization: String): String = "other"`
    : `${doc}fun ${type}(digits: String, localization: String): String {\n    val o = operands(digits) ?: return "other"\n    return ${indent(body).trimStart()}\n}`;
};

/** The support object's plural rules. */
export const categorySource = (locales: ReadonlyArray<string>): string =>
  `${functionCode("cardinal", locales)}

${functionCode("ordinal", locales)}`;
