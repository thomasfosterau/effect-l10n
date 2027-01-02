// Resource text as Android reads it: its escapes, its format specifiers,
// and markup as HTML for `Html.fromHtml`.
import {
  crossesLanguages,
  type Format,
  markupOption,
  type ResourceOptions,
} from "@thomasfosterau/effect-l10n/compiler/internal/native";
import type * as DataModel from "@thomasfosterau/effect-l10n/messageformat/DataModel";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";

/** How markup becomes text: dropped, or HTML. */
export type MarkupMode = "strip" | "html";

/** Text with XML's special characters as entities. */
export const escapeXml = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export const unicodeEscape = (character: string): string =>
  `\\u${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}`;

// Android drops or collapses unquoted whitespace and XML forbids most
// controls; escaping what can't be seen also keeps it reviewable.
export const invisible = /[^\S ]|[\p{Cc}\p{Cf}\uFFFE\uFFFF]/u;

const escapes: Record.ReadonlyRecord<string, string> = {
  "\\": "\\\\",
  "'": "\\'",
  '"': '\\"',
  "\n": "\\n",
  "\t": "\\t",
};

/** Text as the content of a `<string>` or `<item>` that reads back as itself. */
export const escapeResource = (text: string): string => {
  const chars = globalThis.Array.from(text);
  return Array.join(
    Array.map(chars, (char, index) => {
      if (index === 0 && (char === "@" || char === "?")) return `\\${char}`;
      // Gradle's merged resources undo `&gt;`, and `]]>` isn't XML.
      if (char === ">" && chars[index - 1] === "]") return unicodeEscape(char);
      if (char === " ") {
        const edge = index === 0 || index === chars.length - 1 || chars[index - 1] === " ";
        return edge ? "\\u0020" : char;
      }
      return Option.getOrElse(Record.get(escapes, char), () =>
        // `\u` takes four digits, and joiners shape the emoji around them.
        invisible.test(char) && char.length === 1 && char !== "\u200D"
          ? unicodeEscape(char)
          : escapeXml(char),
      );
    }),
    "",
  );
};

/** A format's text for `String.format`, or as it is when it takes no arguments. */
export const formatString = (format: Format, takesArgs: boolean): string =>
  Array.join(
    Array.map(format, (segment) =>
      Predicate.isString(segment)
        ? takesArgs
          ? segment.replaceAll("%", "%%")
          : segment
        : `%${segment.arg}$s`,
    ),
    "",
  );

const escapeHtml = (text: string): string =>
  escapeXml(text).replaceAll('"', "&quot;").replaceAll("'", "&#39;");

/** Text in HTML, where a line break is an element. */
const htmlText = (text: string): string => escapeHtml(text).replaceAll("\n", "<br>");

/** Elements `Html.fromHtml` and Compose's `AnnotatedString.fromHtml` style. */
const elements: Record.ReadonlyRecord<string, string> = {
  b: "b",
  strong: "b",
  i: "i",
  em: "i",
  u: "u",
  s: "strike",
  del: "strike",
  code: "tt",
  sub: "sub",
  sup: "sup",
};

const isLink = (part: DataModel.Markup) => part.name === "a" || part.name === "link";

type MarkupValue = DataModel.Markup["options"][string];

const attribute = (name: string, value: string): string => ` ${name}="${escapeHtml(value)}"`;

/** An option as an attribute; one set by a variable is what `check` reports. */
const optionAttribute = (name: string, option: MarkupValue): string =>
  option.type === "literal" ? attribute(name, option.value) : "";

/** Markup as HTML; what HTML has no element for is an `annotation`, as Android's own. */
const htmlOf = (part: DataModel.Markup, before: DataModel.Pattern): string => {
  const element = isLink(part)
    ? "a"
    : Option.getOrElse(Record.get(elements, part.name), () => "annotation");
  if (part.kind === "close") return `</${element}>`;
  if (part.name === "br") return "<br>";
  const attributes =
    element === "a"
      ? Option.match(markupOption(part, before, "href"), {
          onNone: () => "",
          onSome: (href) => optionAttribute("href", href),
        })
      : element === "annotation"
        ? `${attribute("name", part.name)}${Array.join(
            Array.map(
              Array.filter(Record.toEntries(part.options), ([name]) =>
                /^[A-Za-z][\w-]*$/.test(name),
              ),
              ([name, option]) => optionAttribute(name, option),
            ),
            "",
          )}`
        : "";
  return `<${element}${attributes}>${part.kind === "standalone" ? `</${element}>` : ""}`;
};

const same = (text: string): string => text;

/**
 * How the Android target writes messages into its resources. Without
 * accessors, every plural is a `<plurals>` that the app reads itself.
 */
export const resourceOptions = (
  options: { readonly bidiIsolation: "default" | "none"; readonly markup: MarkupMode },
  hasAccessors = true,
): ResourceOptions => ({
  bidiIsolation: options.bidiIsolation,
  text: options.markup === "html" ? htmlText : same,
  value: options.markup === "html" ? htmlText : same,
  markup: options.markup === "html" ? htmlOf : () => "",
  // The accessor passes `<plurals>` a category it has decided itself, which a
  // table in another language may not have. Every table has the same resources,
  // so a message with such a text in one has a string per category in all.
  holds: (_, message) => !hasAccessors || !crossesLanguages(message),
});
