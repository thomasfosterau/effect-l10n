// A project's messages as Android's resource files.
import * as Locale from "@thomasfosterau/effect-l10n/Locale";
import type * as Lowering from "@thomasfosterau/effect-l10n/compiler/Lowering";
import {
  commentOf,
  dispatchesOf,
  categoriesOf,
  type Resource,
  ResourceBody,
  type ResourceOptions,
  type Shared,
  shareResources,
} from "@thomasfosterau/effect-l10n/compiler/internal/native";
import * as Arr from "effect/Array";
import * as Eq from "effect/Equal";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import { namesOfKeys } from "./names";
import { escapeResource, formatString } from "./strings";

/** The resources the accessors read about a table, by name. */
export interface Markers {
  /** Which localization the table is for. */
  readonly localization: string;
  /** Each plural category the table's plurals can have, as its own name. */
  readonly categories: string;
}

/** A message with its resources in each locale. */
export interface Compiled {
  readonly message: Lowering.Message;
  /** Each locale's decisions, and every resource any locale's lead to. */
  readonly locales: R.ReadonlyRecord<string, Shared>;
  /** Resource names by the core's key. */
  readonly names: R.ReadonlyRecord<string, string>;
  /** The keys that are `<plurals>`, in every locale if in any. */
  readonly plurals: ReadonlyArray<string>;
}

/** A message's resources, which every locale has all of: Android drops one its default lacks. */
export const compile = (
  message: Lowering.Message,
  options: ResourceOptions,
  prefix: string,
): Compiled => {
  const locales = shareResources(message, dispatchesOf(message, options));
  const all = Arr.flatMap(R.values(locales), ({ resources }) => resources);
  return {
    message,
    locales,
    names: namesOfKeys(message.id, prefix, Arr.dedupe(Arr.map(all, (r) => r.key))),
    plurals: Arr.dedupe(
      Arr.flatMap(all, (r) => (ResourceBody.$is("Plural")(r.body) ? [r.key] : [])),
    ),
  };
};

const element = (
  { names, plurals }: Compiled,
  resource: Resource,
  locale: string,
  attributes: string,
): string => {
  const name = `name="${names[resource.key] ?? resource.key}"`;
  const takesArgs = Arr.isReadonlyArrayNonEmpty(resource.args);
  // A text from another language has that language's categories, in a table for this one.
  const inTable = (categories: Extract<ResourceBody, { _tag: "Plural" }>["categories"]) =>
    Arr.flatMap(categoriesOf(locale, "cardinal"), (category) =>
      Option.toArray(
        Option.map(
          Option.orElse(
            Arr.findFirst(categories, (c) => c.category === category),
            () => Arr.findFirst(categories, (c) => c.category === "other"),
          ),
          ({ format }) => ({ category, format }),
        ),
      ),
    );
  const textOf = (format: Parameters<typeof formatString>[0]) =>
    escapeResource(formatString(format, takesArgs));
  if (Arr.contains(plurals, resource.key)) {
    const items = ResourceBody.$match(resource.body, {
      // Android's lint has a locale without one of its categories as an error.
      Text: ({ format }) =>
        Arr.map(categoriesOf(locale, "cardinal"), (category) => ({ category, format })),
      Plural: ({ categories }) => inTable(categories),
    });
    return `    <plurals ${name}${attributes}>\n${Arr.join(
      Arr.map(
        items,
        ({ category, format }) => `        <item quantity="${category}">${textOf(format)}</item>\n`,
      ),
      "",
    )}    </plurals>\n`;
  }
  const text = ResourceBody.$is("Text")(resource.body) ? textOf(resource.body.format) : "";
  // Without arguments a `%` is only a `%`, which aapt2 can't tell.
  const unformatted = !takesArgs && text.includes("%") ? ' formatted="false"' : "";
  return `    <string ${name}${attributes}${unformatted}>${text}</string>\n`;
};

/** A comment, which can't hold `--` or end with `-`. */
const comment = (text: string): string => `    <!-- ${text.replaceAll(/-(?=-|$)/g, "- ")} -->\n`;

/** Whether a message's text is only in the default table, because it is the same everywhere. */
const isUntranslated = ({ message, locales }: Compiled, sourceLocale: string): boolean => {
  const bodies = (locale: string) =>
    Arr.map(locales[locale]?.resources ?? [], ({ key, body }) => ({ key, body }));
  return (
    message.doNotTranslate &&
    Arr.every(R.keys(locales), (locale) => Eq.equals(bodies(locale), bodies(sourceLocale)))
  );
};

/** A table's `strings.xml`: the default one, or a locale's. */
const table = (
  compiled: ReadonlyArray<Compiled>,
  markers: Option.Option<Markers>,
  sourceLocale: string,
  locale: string,
  isDefault: boolean,
): string => {
  const localization = Option.match(markers, {
    onNone: () => "",
    onSome: ({ localization: name, categories }) =>
      `    <!-- The localization this table is for, and its plural categories, which the accessors read. -->
    <string name="${name}">${locale}</string>
    <plurals name="${categories}">
${Arr.join(
  Arr.map(
    categoriesOf(locale, "cardinal"),
    (category) => `        <item quantity="${category}">${category}</item>\n`,
  ),
  "",
)}    </plurals>\n`,
  });
  const entries = Arr.map(compiled, (each) => {
    const untranslated = isUntranslated(each, sourceLocale);
    if (untranslated && !isDefault) return "";
    const attributes = untranslated ? ' translatable="false"' : "";
    return `${Option.match(commentOf(each.message), { onNone: () => "", onSome: comment })}${Arr.join(
      Arr.map(each.locales[locale]?.resources ?? [], (r) => element(each, r, locale, attributes)),
      "",
    )}`;
  });
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- Generated by effect-l10n. Do not edit. -->
<resources>
${localization}${Arr.join(entries, "")}</resources>
`;
};

const localesConfig = (locales: ReadonlyArray<string>): string =>
  `<?xml version="1.0" encoding="utf-8"?>
<!-- Generated by effect-l10n. Do not edit. -->
<locale-config xmlns:android="http://schemas.android.com/apk/res/android">
${Arr.join(
  Arr.map(locales, (locale) => `    <locale android:name="${locale}" />\n`),
  "",
)}</locale-config>
`;

/** Every resource file, by its path under the module's `src/main`. */
export const resourceFiles = (
  project: Lowering.Project,
  compiled: ReadonlyArray<Compiled>,
  options: { readonly file: string; readonly markers: Option.Option<Markers> },
): R.ReadonlyRecord<string, string> => {
  const source: string = project.sourceLocale;
  const file = (qualifier: string) => `res/values${qualifier}/${options.file}.xml`;
  const tableOf = (locale: string, isDefault: boolean) =>
    table(compiled, options.markers, source, locale, isDefault);
  // Android takes the default table to be English when it matches the
  // user's languages, so any other source language also has its own.
  const labelled = Arr.filter(
    project.locales,
    (locale) => locale !== source || new Intl.Locale(locale).language !== "en",
  );
  return R.fromEntries([
    [file(""), tableOf(source, true)] as const,
    ...Arr.map(
      labelled,
      (locale) => [file(`-${Locale.androidQualifier(locale)}`), tableOf(locale, false)] as const,
    ),
    ["res/xml/locales_config.xml", localesConfig(project.locales)] as const,
  ]);
};
