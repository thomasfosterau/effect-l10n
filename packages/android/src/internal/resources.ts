// A project's messages as Android's resource files.
import * as Locale from "@thomasfosterau/effect-l10n/Locale";
import type * as Lowering from "@thomasfosterau/effect-l10n/compiler/Lowering";
import {
  commentOf,
  dispatchesOf,
  categoriesOf,
  type Format,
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
import { namesOfKeys, repeated } from "./names";
import { escapeResource, formatString } from "./strings";

/** The resources the accessors read about a table, by name. */
export interface Markers {
  /** Which localization the table is for. */
  readonly localization: string;
  /** Each plural category the table's plurals can have, as its own name. */
  readonly categories: string;
}

/** How a platform's tables are written. */
export interface TableOptions {
  readonly sourceLocale: string;
  /** A resource's text, given whether it takes arguments. */
  readonly text: (format: Format, takesArgs: boolean) => string;
  /** What `<string>` needs, given its text, to say that it takes no arguments. */
  readonly unformatted: (text: string) => string;
  /** The resources that say what the table is, for a locale. */
  readonly markers: (locale: string) => string;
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

/** Two messages that need the same resource name, or one that needs one of the accessors'. */
export const resourceClash = (
  compiled: ReadonlyArray<Compiled>,
  taken: ReadonlyArray<string>,
): Option.Option<string> =>
  Option.map(
    repeated(
      [
        ...Array.map(taken, (name) => ({ name, by: "the accessors" })),
        ...Array.flatMap(compiled, ({ message, names }) =>
          Array.map(Record.values(names), (name) => ({ name, by: `message ${message.id}` })),
        ),
      ],
      ({ name }) => name,
    ),
    ([before, each]) => `${before.by} and ${each.by} both need the resource name ${each.name}`,
  );

const element = (
  { names, plurals }: Compiled,
  resource: Resource,
  locale: string,
  attributes: string,
  options: TableOptions,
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
  const textOf = (format: Format) => options.text(format, takesArgs);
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
  const unformatted = takesArgs ? "" : options.unformatted(text);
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
export const table = (
  compiled: ReadonlyArray<Compiled>,
  options: TableOptions,
  locale: string,
  isDefault: boolean,
): string => {
  const entries = Array.map(compiled, (each) => {
    const untranslated = isUntranslated(each, options.sourceLocale);
    if (untranslated && !isDefault) return "";
    const attributes = untranslated ? ' translatable="false"' : "";
    return `${Option.match(commentOf(each.message), { onNone: () => "", onSome: comment })}${Array.join(
      Array.map(each.locales[locale]?.resources ?? [], (resource) =>
        element(each, resource, locale, attributes, options),
      ),
      "",
    )}`;
  });
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- Generated by effect-l10n. Do not edit. -->
<resources>
${options.markers(locale)}${Array.join(entries, "")}</resources>
`;
};

const markerResources =
  (markers: Option.Option<Markers>) =>
  (locale: string): string =>
    Option.match(markers, {
      onNone: () => "",
      onSome: ({ localization, categories }) =>
        `    <!-- The localization this table is for, and its plural categories, which the accessors read. -->
    <string name="${localization}">${locale}</string>
    <plurals name="${categories}">
${Array.join(
  Array.map(
    categoriesOf(locale, "cardinal"),
    (category) => `        <item quantity="${category}">${category}</item>\n`,
  ),
  "",
)}    </plurals>\n`,
    });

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
  const written: TableOptions = {
    sourceLocale: source,
    text: (format, takesArgs) => escapeResource(formatString(format, takesArgs)),
    // Without arguments a `%` is only a `%`, which aapt2 can't tell.
    unformatted: (text) => (text.includes("%") ? ' formatted="false"' : ""),
    markers: markerResources(options.markers),
  };
  const tableOf = (locale: string, isDefault: boolean) =>
    table(compiled, written, locale, isDefault);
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
