// CLDR's plural rules as Kotlin, which choose every plural category: the
// platform's own read the device's language, not the resources'.
import {
  type Condition,
  type Relation,
  type Rule,
  rulesOf,
} from "@thomasfosterau/effect-l10n/compiler/internal/native";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import { indent, kotlinString } from "./kotlin";

/** A relation: `n % 100 in 11..13`. `n` is a `Double` in no range unless it is whole. */
const relationCode = ({ operand, modulo, negated, values, ranges }: Relation): string => {
  const real = operand === "n";
  const x = `o.${operand}${Option.match(modulo, {
    onNone: () => "",
    onSome: (m) => ` % ${m}${real ? ".0" : ""}`,
  })}`;
  const args = [
    ...Arr.map(values, (n) => `${n}L..${n}L`),
    ...Arr.map(ranges, ([low, high]) => `${low}L..${high}L`),
  ];
  return `${negated ? "!" : ""}matches(${Arr.join([x, ...args], ", ")})`;
};

const conditionCode = (condition: Condition): string =>
  Arr.join(
    Arr.map(condition, (and) => Arr.join(Arr.map(and, relationCode), " && ")),
    " || ",
  );

const rulesCode = (rules: ReadonlyArray<Rule>): string =>
  `when {\n${Arr.join(
    Arr.map(rules, (rule) => `    ${conditionCode(rule.condition)} -> "${rule.category}"\n`),
    "",
  )}    else -> "other"\n}`;

/** A `when` over the localization, the locales whose code is the same together. */
const byLocalization = (codes: R.ReadonlyRecord<string, string>, otherwise: string): string => {
  const distinct = Arr.filter(Arr.dedupe(R.values(codes)), (code) => code !== otherwise);
  return Arr.isReadonlyArrayEmpty(distinct)
    ? otherwise
    : `when (localization) {\n${Arr.join(
        Arr.map(distinct, (code) => {
          const locales = Arr.filter(R.keys(codes), (locale) => codes[locale] === code);
          return `    ${Arr.join(Arr.map(locales, kotlinString), ", ")} -> ${indent(code).trimStart()}\n`;
        }),
        "",
      )}    else -> ${otherwise}\n}`;
};

const functionCode = (type: "cardinal" | "ordinal", locales: ReadonlyArray<string>): string => {
  const codes = R.fromEntries(
    Arr.map(locales, (locale) => {
      const rules = rulesOf(locale, type);
      return [locale, Arr.isReadonlyArrayEmpty(rules) ? '"other"' : rulesCode(rules)] as const;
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
