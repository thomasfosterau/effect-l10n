// What the web output needs to share implementations along fallback chains:
// each locale's chain as the runtime walks it, the locales of a message with
// an implementation of their own, and the CLDR parents negotiation needs
// beyond truncation.
import * as Lowering from "@thomasfosterau/effect-l10n/compiler/Lowering";
import { parentLocales } from "@thomasfosterau/effect-l10n/Locale";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as String from "effect/String";

/** Locales to try after a locale, by locale; the base locale is tried last and left out. */
export type Chains = Record.ReadonlyRecord<string, ReadonlyArray<string>>;

/**
 * Each locale's chain as the runtime walks it: its fallbacks that are
 * project locales, up to the base locale. Locales that fall straight back
 * to the base locale are left out.
 */
export const chainsOf = (
  locales: ReadonlyArray<string>,
  base: string,
  fallbacks: Record.ReadonlyRecord<string, ReadonlyArray<string>>,
): Chains =>
  Record.fromEntries(
    Array.filterMap(locales, (locale) => {
      const chain = Array.takeWhile(
        Array.filter(
          Option.getOrElse(Record.get(fallbacks, locale), () => []),
          (line) => line !== locale && Array.contains(locales, line),
        ),
        (line) => line !== base,
      );
      return locale === base || Array.isReadonlyArrayEmpty(chain)
        ? Result.failVoid
        : Result.succeed([locale, chain] as const);
    }),
  );

/**
 * A message's locales whose text formats in another locale, by locale.
 * Decided here, from each text's own locale: the runtime can't tell a
 * missing translation from one that compiles to the same code as its
 * fallback, and the two format differently.
 */
export const formatLocalesOf = (
  locales: Lowering.Message["locales"],
): Record.ReadonlyRecord<string, string> =>
  Record.filterMap(locales, (lowered, locale) => {
    const format = Lowering.formatLocale(lowered);
    return format === locale ? Result.failVoid : Result.succeed(format);
  });

/**
 * A message's implementations by locale, keeping only those the runtime
 * can't reach along the locale's chain: a locale whose code is the code its
 * chain resolves to inherits it. The base locale always keeps its own.
 */
export const ownImplementations = (
  byLocale: Record.ReadonlyRecord<string, string>,
  base: string,
  chains: Chains,
): Record.ReadonlyRecord<string, string> => {
  // Whether a locale keeps its code; a cycle in explicit fallbacks keeps it.
  const keeps = (locale: string, visiting: ReadonlyArray<string>): boolean => {
    if (locale === base || !Record.has(byLocale, locale) || Array.contains(visiting, locale))
      return true;
    const resolved = Option.getOrElse(
      Array.findFirst(
        Option.getOrElse(Record.get(chains, locale), () => []),
        (line) => Record.has(byLocale, line) && keeps(line, [...visiting, locale]),
      ),
      () => base,
    );
    return byLocale[resolved] !== byLocale[locale];
  };
  return Record.filter(byLocale, (_, locale) => keeps(locale, []));
};

/** The tag with its last subtag dropped, and any single-letter one before it, as the runtime truncates. */
const truncate = (tag: string): Option.Option<string> => {
  const rest = Array.dropRight(String.split(tag, "-"), 1);
  return Option.map(
    Array.findLastIndex(rest, (text) => text.length > 1),
    (index) => Array.join(Array.take(rest, index + 1), "-"),
  );
};

const cldrParent = (tag: string): Option.Option<string> =>
  Option.orElse(Record.get(parentLocales, tag), () => truncate(tag));

const lineage = (tag: string, parent: (t: string) => Option.Option<string>): Array<string> =>
  Option.match(parent(tag), {
    onNone: () => [tag],
    onSome: (path) => [tag, ...lineage(path, parent)],
  });

const depth = (tag: string) => lineage(tag, cldrParent).length;

/**
 * The parents `negotiate` needs beyond truncation, by lower-case tag, so
 * that a requested tag reaches its nearest CLDR ancestor among the
 * project's locales (`en-NZ` → `en-001` rather than `en` in a project with
 * both). A project without regional groupings such as `en-001` needs none.
 */
export const negotiationParents = (
  locales: ReadonlyArray<string>,
): Record.ReadonlyRecord<string, string> => {
  const has = (tag: string) =>
    Array.some(locales, (locale) => String.toLowerCase(locale) === String.toLowerCase(tag));
  const nearest = (steps: ReadonlyArray<string>) => Array.findFirst(steps, has);
  const reached = (tag: string, parents: Record.ReadonlyRecord<string, string>) =>
    nearest(
      lineage(tag, (text) =>
        has(text)
          ? Option.none()
          : Option.orElse(Record.get(parents, String.toLowerCase(text)), () => truncate(text)),
      ),
    );
  // Parents before their children, so a child's walk sees its parent's entry.
  const tags = Array.sort(Record.keys(parentLocales), Order.mapInput(Order.Number, depth));
  return Array.reduce(tags, Record.empty<string, string>(), (parents, tag) =>
    Option.getOrUndefined(reached(tag, parents)) ===
    Option.getOrUndefined(nearest(lineage(tag, cldrParent)))
      ? parents
      : Record.set(parents, String.toLowerCase(tag), parentLocales[tag] ?? tag),
  );
};
