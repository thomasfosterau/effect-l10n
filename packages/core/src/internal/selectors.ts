// What a message selects on, for validating a translation and for telling a
// translator which plural categories its language needs.
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type * as DataModel from "../messageformat/DataModel";
import { functionOf, selectionKind } from "../messageformat/internal/declarations";
import * as PluralRules from "../messageformat/internal/pluralRules";

/** Each selector's variable, and the function it selects through. */
export const selectors = (
  message: DataModel.Message,
): ReadonlyArray<readonly [name: string, fn: Option.Option<DataModel.FunctionRef>]> =>
  message.type === "select"
    ? Array.map(message.selectors, (selector) => [
        selector.name,
        functionOf(message, selector.name),
      ])
    : [];

/** The plural rule type a selector's function selects with, if any. */
export const pluralType = (fn: DataModel.FunctionRef): Option.Option<Intl.PluralRuleType> => {
  const kind = selectionKind(fn);
  return kind === "plural"
    ? Option.some("cardinal")
    : kind === "ordinal"
      ? Option.some("ordinal")
      : Option.none();
};

/** Each plural selector's variable, with every category `locale` has for it. */
export const pluralCategories = (
  message: DataModel.Message,
  locale: string,
): ReadonlyArray<{ readonly variable: string; readonly categories: ReadonlyArray<string> }> =>
  Array.filterMap(selectors(message), ([variable, fn]) =>
    Option.match(Option.flatMap(fn, pluralType), {
      onNone: () => Result.failVoid,
      onSome: (type) =>
        Result.succeed({ variable, categories: PluralRules.categories(locale, type) }),
    }),
  );
