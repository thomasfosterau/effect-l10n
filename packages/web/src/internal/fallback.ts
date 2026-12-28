// What the web output needs to share implementations along fallback chains:
// each locale's chain as the runtime walks it, the locales of a message with
// an implementation of their own, and the CLDR parents negotiation needs
// beyond truncation.
import { parentLocales } from "@thomasfosterau/effect-l10n/Locale";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as R from "effect/Record";
import * as Result from "effect/Result";
import * as Str from "effect/String";

/** Locales to try after a locale, by locale; the base locale is tried last and left out. */
export type Chains = R.ReadonlyRecord<string, ReadonlyArray<string>>;

/**
 * Each locale's chain as the runtime walks it: its fallbacks that are
 * project locales, up to the base locale. Locales that fall straight back
 * to the base locale are left out.
 */
export const chainsOf = (
  locales: ReadonlyArray<string>,
  base: string,
  fallbacks: R.ReadonlyRecord<string, ReadonlyArray<string>>,
): Chains =>
  R.fromEntries(
    Arr.filterMap(locales, (locale) => {
      const chain = Arr.takeWhile(
        Arr.filter(
          Option.getOrElse(R.get(fallbacks, locale), () => []),
          (l) => l !== locale && Arr.contains(locales, l),
        ),
        (l) => l !== base,
      );
      return locale === base || Arr.isReadonlyArrayEmpty(chain)
        ? Result.failVoid
        : Result.succeed([locale, chain] as const);
    }),
  );

const languageAndScript = (locale: string): string => {
  const { language, script } = new Intl.Locale(locale).maximize();
  return `${language}-${script}`;
};

/**
 * The locale a locale's text formats in: its own, unless the text is from
 * another language or script, when it is that text's locale. Regional
 * inheritance keeps the requested locale, so `en-AU` text from `en-001`
 * still formats as Australian.
 */
export const formatLocaleOf = (locale: string, from: string): string =>
  languageAndScript(locale) === languageAndScript(from) ? locale : from;

/**
 * A message's locales whose text formats in another locale, by locale.
 * Decided here, from each text's own locale: the runtime can't tell a
 * missing translation from one that compiles to the same code as its
 * fallback, and the two format differently.
 */
export const formatLocalesOf = (
  locales: R.ReadonlyRecord<string, { readonly from: string }>,
): R.ReadonlyRecord<string, string> =>
  R.filterMap(locales, ({ from }, locale) => {
    const format = formatLocaleOf(locale, from);
    return format === locale ? Result.failVoid : Result.succeed(format);
  });

/**
 * A message's implementations by locale, keeping only those the runtime
 * can't reach along the locale's chain: a locale whose code is the code its
 * chain resolves to inherits it. The base locale always keeps its own.
 */
export const ownImplementations = (
  byLocale: R.ReadonlyRecord<string, string>,
  base: string,
  chains: Chains,
): R.ReadonlyRecord<string, string> => {
  // Whether a locale keeps its code; a cycle in explicit fallbacks keeps it.
  const keeps = (locale: string, visiting: ReadonlyArray<string>): boolean => {
    if (locale === base || !R.has(byLocale, locale) || Arr.contains(visiting, locale)) return true;
    const resolved = Option.getOrElse(
      Arr.findFirst(
        Option.getOrElse(R.get(chains, locale), () => []),
        (l) => R.has(byLocale, l) && keeps(l, [...visiting, locale]),
      ),
      () => base,
    );
    return byLocale[resolved] !== byLocale[locale];
  };
  return R.filter(byLocale, (_, locale) => keeps(locale, []));
};

/** The tag with its last subtag dropped, and any single-letter one before it, as the runtime truncates. */
const truncate = (tag: string): Option.Option<string> => {
  const rest = Arr.dropRight(Str.split(tag, "-"), 1);
  return Option.map(
    Arr.findLastIndex(rest, (s) => s.length > 1),
    (i) => Arr.join(Arr.take(rest, i + 1), "-"),
  );
};

const cldrParent = (tag: string): Option.Option<string> =>
  Option.orElse(R.get(parentLocales, tag), () => truncate(tag));

const lineage = (tag: string, parent: (t: string) => Option.Option<string>): Array<string> =>
  Option.match(parent(tag), { onNone: () => [tag], onSome: (p) => [tag, ...lineage(p, parent)] });

const depth = (tag: string) => lineage(tag, cldrParent).length;

/**
 * The parents `negotiate` needs beyond truncation, by lower-case tag, so
 * that a requested tag reaches its nearest CLDR ancestor among the
 * project's locales (`en-NZ` → `en-001` rather than `en` in a project with
 * both). A project without regional groupings such as `en-001` needs none.
 */
export const negotiationParents = (
  locales: ReadonlyArray<string>,
): R.ReadonlyRecord<string, string> => {
  const has = (tag: string) =>
    Arr.some(locales, (l) => Str.toLowerCase(l) === Str.toLowerCase(tag));
  const nearest = (steps: ReadonlyArray<string>) => Arr.findFirst(steps, has);
  const reached = (tag: string, parents: R.ReadonlyRecord<string, string>) =>
    nearest(
      lineage(tag, (t) =>
        has(t)
          ? Option.none()
          : Option.orElse(R.get(parents, Str.toLowerCase(t)), () => truncate(t)),
      ),
    );
  // Parents before their children, so a child's walk sees its parent's entry.
  const tags = Arr.sort(R.keys(parentLocales), Order.mapInput(Order.Number, depth));
  return Arr.reduce(tags, R.empty<string, string>(), (parents, tag) =>
    Option.getOrUndefined(reached(tag, parents)) ===
    Option.getOrUndefined(nearest(lineage(tag, cldrParent)))
      ? parents
      : R.set(parents, Str.toLowerCase(tag), parentLocales[tag] ?? tag),
  );
};
