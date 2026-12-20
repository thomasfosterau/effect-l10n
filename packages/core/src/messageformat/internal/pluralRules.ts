import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const Json = Schema.fromJsonString(Schema.Unknown);
const encodeOptions = Schema.encodeSync(Json);

const rulesCache = /* @__PURE__ */ MutableHashMap.empty<string, Intl.PluralRules>();
const categoriesCache = /* @__PURE__ */ MutableHashMap.empty<string, ReadonlyArray<string>>();

export const rules = (locale: string, options: Intl.PluralRulesOptions): Intl.PluralRules => {
  const key = `${locale}\u0000${encodeOptions(options)}`;
  return Option.getOrElse(MutableHashMap.get(rulesCache, key), () => {
    const built = new Intl.PluralRules(locale, options);
    MutableHashMap.set(rulesCache, key, built);
    return built;
  });
};

export const categories = (locale: string, type: Intl.PluralRuleType): ReadonlyArray<string> => {
  const key = `${type} ${locale}`;
  return Option.getOrElse(MutableHashMap.get(categoriesCache, key), () => {
    const found = rules(locale, { type }).resolvedOptions().pluralCategories;
    MutableHashMap.set(categoriesCache, key, found);
    return found;
  });
};
