// Leaves out of a regional variant's tables what the support code finds in
// the localizations the variant inherits from.
import type { Resource } from "@thomasfosterau/effect-l10n/compiler/internal/native";
import * as Arr from "effect/Array";
import * as Eq from "effect/Equal";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import type { Entry } from "./catalog";

/** Each regional variant's served ancestors, nearest first; other locales have none. */
export type Ancestors = R.ReadonlyRecord<string, ReadonlyArray<string>>;

/** The served locales each variant falls back to, the source last. */
export const ancestorsOf = (project: {
  readonly locales: ReadonlyArray<string>;
  readonly fallbacks: R.ReadonlyRecord<string, ReadonlyArray<string>>;
  readonly variants?: R.ReadonlyRecord<string, string>;
}): Ancestors =>
  R.map(
    R.filter(project.variants ?? {}, (_, variant) => Arr.contains(project.locales, variant)),
    (_, variant) =>
      Arr.filter(
        project.fallbacks[variant] ?? [],
        (locale) => locale !== variant && Arr.contains(project.locales, locale),
      ),
  );

/** The resource `key` has in a localization's own table, or else in the first ancestor's that has it. */
const find = (
  entry: Entry,
  key: string,
  locales: ReadonlyArray<string>,
  ancestors: Ancestors,
): Option.Option<Resource> =>
  Arr.findFirst(locales, (locale) =>
    Option.filter(
      Option.flatMap(R.get(entry.locales, locale), ({ resources }) =>
        Arr.findFirst(resources, (r) => r.key === key),
      ),
      (resource) => isWritten(entry, locale, resource, ancestors),
    ),
  );

const isWritten = (
  entry: Entry,
  locale: string,
  resource: Resource,
  ancestors: Ancestors,
): boolean =>
  Option.match(R.get(ancestors, locale), {
    onNone: () => true,
    onSome: (rest) =>
      Option.exists(R.get(entry.locales, locale), (own) => own.translated) ||
      !Option.exists(find(entry, resource.key, rest, ancestors), (inherited) =>
        Eq.equals(inherited.body, resource.body),
      ),
  });

/**
 * An entry with only what each variant overrides, and the text it inherits
 * from a locale that isn't served, which has no table of its own. A variant
 * means to inherit that, so it needs no review.
 */
export const withoutInherited =
  (ancestors: Ancestors) =>
  (entry: Entry): Entry => ({
    comment: entry.comment,
    locales: R.map(entry.locales, ({ translated, resources }, locale) => ({
      translated: translated || R.has(ancestors, locale),
      resources: Arr.filter(resources, (r) => isWritten(entry, locale, r, ancestors)),
    })),
  });
