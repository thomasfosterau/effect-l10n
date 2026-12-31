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
import * as Array from "effect/Array";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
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
  readonly locales: Record.ReadonlyRecord<string, Shared>;
  /** Resource names by the core's key. */
  readonly names: Record.ReadonlyRecord<string, string>;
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
  const all = Array.flatMap(Record.values(locales), ({ resources }) => resources);
  return {
    message,
    locales,
    names: namesOfKeys(
      message.id,
      prefix,
      Array.dedupe(Array.map(all, (resource) => resource.key)),
    ),
    plurals: Array.dedupe(
      Array.flatMap(all, (resource) =>
        ResourceBody.$is("Plural")(resource.body) ? [resource.key] : [],
      ),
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
  const takesArgs = Array.isReadonlyArrayNonEmpty(resource.args);
  // A text from another language has that language's categories, in a table for this one.
  const inTable = (categories: Extract<ResourceBody, { _tag: "Plural" }>["categories"]) =>
    Array.flatMap(categoriesOf(locale, "cardinal"), (category) =>
      Option.toArray(
        Option.map(
          Option.orElse(
            Array.findFirst(categories, (current) => current.category === category),
            () => Array.findFirst(categories, (current) => current.category === "other"),
          ),
          ({ format }) => ({ category, format }),
        ),
      ),
    );
  const textOf = (format: Parameters<typeof formatString>[0]) =>
    escapeResource(formatString(format, takesArgs));
  if (Array.contains(plurals, resource.key)) {
    const items = ResourceBody.$match(resource.body, {
      // Android's lint has a locale without one of its categories as an error.
      Text: ({ format }) =>
        Array.map(categoriesOf(locale, "cardinal"), (category) => ({ category, format })),
      Plural: ({ categories }) => inTable(categories),
    });
    return `    <plurals ${name}${attributes}>\n${Array.join(
      Array.map(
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
    Array.map(locales[locale]?.resources ?? [], ({ key, body }) => ({ key, body }));
  return (
    message.doNotTranslate &&
    Array.every(Record.keys(locales), (locale) =>
      Equal.equals(bodies(locale), bodies(sourceLocale)),
    )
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
${Array.join(
  Array.map(
    categoriesOf(locale, "cardinal"),
    (category) => `        <item quantity="${category}">${category}</item>\n`,
  ),
  "",
)}    </plurals>\n`,
  });
  const entries = Array.map(compiled, (each) => {
    const untranslated = isUntranslated(each, sourceLocale);
    if (untranslated && !isDefault) return "";
    const attributes = untranslated ? ' translatable="false"' : "";
    return `${Option.match(commentOf(each.message), { onNone: () => "", onSome: comment })}${Array.join(
      Array.map(each.locales[locale]?.resources ?? [], (resource) =>
        element(each, resource, locale, attributes),
      ),
      "",
    )}`;
  });
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- Generated by effect-l10n. Do not edit. -->
<resources>
${localization}${Array.join(entries, "")}</resources>
`;
};

const localesConfig = (locales: ReadonlyArray<string>): string =>
  `<?xml version="1.0" encoding="utf-8"?>
<!-- Generated by effect-l10n. Do not edit. -->
<locale-config xmlns:android="http://schemas.android.com/apk/res/android">
${Array.join(
  Array.map(locales, (locale) => `    <locale android:name="${locale}" />\n`),
  "",
)}</locale-config>
`;

/** Every resource file, by its path under the module's `src/main`. */
export const resourceFiles = (
  project: Lowering.Project,
  compiled: ReadonlyArray<Compiled>,
  options: { readonly file: string; readonly markers: Option.Option<Markers> },
): Record.ReadonlyRecord<string, string> => {
  const source: string = project.sourceLocale;
  const file = (qualifier: string) => `res/values${qualifier}/${options.file}.xml`;
  const tableOf = (locale: string, isDefault: boolean) =>
    table(compiled, options.markers, source, locale, isDefault);
  // Android takes the default table to be English when it matches the
  // user's languages, so any other source language also has its own.
  const labelled = Array.filter(
    project.locales,
    (locale) => locale !== source || new Intl.Locale(locale).language !== "en",
  );
  return Record.fromEntries([
    [file(""), tableOf(source, true)] as const,
    ...Array.map(
      labelled,
      (locale) => [file(`-${Locale.androidQualifier(locale)}`), tableOf(locale, false)] as const,
    ),
    ["res/xml/locales_config.xml", localesConfig(project.locales)] as const,
  ]);
};
