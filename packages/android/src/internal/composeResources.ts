// A project's messages as Compose Multiplatform's resource files, which read
// some things differently from Android's own.
import type * as Lowering from "@thomasfosterau/effect-l10n/compiler/Lowering";
import type { Format, ResourceOptions } from "@thomasfosterau/effect-l10n/compiler/internal/native";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import { type Compiled, table, type TableOptions } from "./resources";
import { escapeXml, formatString, invisible, unicodeEscape } from "./strings";

/**
 * Text as the content of an element. Compose undoes `\n`, `\t`, `\uXXXX` and
 * `\\`, and keeps quotes and spaces as they are.
 */
export const escapeComposeResource = (text: string): string =>
  Array.join(
    Array.map(globalThis.Array.from(text), (char) => {
      if (char === "\\") return "\\\\";
      if (char === "\n") return "\\n";
      if (char === "\t") return "\\t";
      return invisible.test(char) && char.length === 1 && char !== "\u200D"
        ? unicodeEscape(char)
        : escapeXml(char);
    }),
    "",
  );

/**
 * How messages are written into Compose's resources. Its plurals choose by
 * the device's language, for whole numbers only, and can't be asked for a
 * category, so with accessors each category is a string.
 */
export const composeResourceOptions = (
  bidiIsolation: "default" | "none",
  hasAccessors: boolean,
): ResourceOptions => ({
  bidiIsolation,
  text: (text) => text,
  value: (text) => text,
  markup: () => "",
  holds: () => !hasAccessors,
});

/** The codes ISO 639 withdrew, which some Android versions still give a device's language. */
const withdrawn: Record.ReadonlyRecord<string, string> = { he: "iw", id: "in", yi: "ji" };

/** Regions that write a language in a script which isn't their device's to say. */
const scriptRegions: Record.ReadonlyRecord<string, ReadonlyArray<string>> = {
  "zh-Hant": ["TW", "HK", "MO"],
};

const isScriptOrCode = (subtag: string) => !/^[A-Z]{2}$/.test(subtag);

/** The qualifier of a language and the script and region after it, if it has them. */
const qualifier = (language: string, rest: ReadonlyArray<string>): string => {
  if (Array.some(rest, isScriptOrCode)) return Array.join(["b", language, ...rest], "+");
  return Array.join([language, ...Array.map(rest, (region) => `r${region}`)], "-");
};

const scriptOf = (tag: string) => new Intl.Locale(tag).maximize().script;

const languageOf = (locale: string) => new Intl.Locale(locale).language;

/** A locale's own qualifiers, and those of devices that don't say its script. */
const qualifiersOf = (locale: string) => {
  const { language, script, region } = new Intl.Locale(locale);
  const languages = [language, ...Option.toArray(Record.get(withdrawn, language))];
  const regions = Array.fromNullishOr(region);
  const scripts = Array.fromNullishOr(script);
  const isUsual = scriptOf(Array.join([language, ...regions], "-")) === script;
  const unscripted = [
    ...(isUsual ? [regions] : []),
    ...Array.map(
      region === undefined ? (scriptRegions[`${language}-${script}`] ?? []) : [],
      (each) => [each],
    ),
  ];
  return {
    own: Array.map(languages, (each) => qualifier(each, [...scripts, ...regions])),
    others: Array.flatMap(languages, (each) =>
      Array.map(unscripted, (rest) => qualifier(each, rest)),
    ),
  };
};

/**
 * Each table's qualifier, and the locale it is for. Compose matches a
 * language, script and region exactly, and stops when a device that says no
 * script could have either of two, so those have tables of their own.
 */
export const tableLocales = (
  sourceLocale: string,
  locales: ReadonlyArray<string>,
): Record.ReadonlyRecord<string, string> => {
  // A device that has the source's language reads the default table, unless
  // another locale's table is nearer.
  const labelled = Array.filter(
    locales,
    (locale) =>
      locale !== sourceLocale ||
      Array.some(
        locales,
        (other) => other !== sourceLocale && languageOf(other) === languageOf(sourceLocale),
      ),
  );
  const all = Array.map(labelled, (locale) => ({ locale, ...qualifiersOf(locale) }));
  return Record.fromEntries([
    ...Array.flatMap(all, ({ locale, others }) =>
      Array.map(others, (each) => [each, locale] as const),
    ),
    ...Array.flatMap(all, ({ locale, own }) => Array.map(own, (each) => [each, locale] as const)),
  ]);
};

/** Every resource file, by its path. */
export const composeResourceFiles = (
  project: Lowering.Project,
  compiled: ReadonlyArray<Compiled>,
  { file, marker }: { readonly file: string; readonly marker: Option.Option<string> },
): Record.ReadonlyRecord<string, string> => {
  const source: string = project.sourceLocale;
  const options: TableOptions = {
    sourceLocale: source,
    text: (format: Format, takesArgs) =>
      // The accessors read `%%`; Compose's own functions only replace `%1$s`.
      escapeComposeResource(formatString(format, takesArgs && Option.isSome(marker))),
    unformatted: () => "",
    markers: (locale) =>
      Option.match(marker, {
        onNone: () => "",
        onSome: (name) =>
          `    <!-- The localization this table is for, which the accessors read. -->
    <string name="${name}">${locale}</string>\n`,
      }),
  };
  return {
    [`composeResources/values/${file}.xml`]: table(compiled, options, source, true),
    ...Record.fromEntries(
      Array.map(
        Record.toEntries(tableLocales(source, project.locales)),
        ([name, locale]) =>
          [
            `composeResources/values-${name}/${file}.xml`,
            table(compiled, options, locale, false),
          ] as const,
      ),
    ),
  };
};
