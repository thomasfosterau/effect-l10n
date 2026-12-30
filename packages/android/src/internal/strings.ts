// Resource text as Android reads it: its escapes, its format specifiers,
// and markup as HTML for `Html.fromHtml`.
import {
  type Format,
  markupOption,
  type ResourceOptions,
} from "@thomasfosterau/effect-l10n/compiler/internal/native";
import * as Lowering from "@thomasfosterau/effect-l10n/compiler/Lowering";
import type * as DataModel from "@thomasfosterau/effect-l10n/messageformat/DataModel";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as R from "effect/Record";

/** How markup becomes text: dropped, or HTML. */
export type MarkupMode = "strip" | "html";

/** Text with XML's special characters as entities. */
const escapeXml = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const unicodeEscape = (c: string): string =>
  `\\u${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}`;

// Android drops or collapses unquoted whitespace and XML forbids most
// controls; escaping what can't be seen also keeps it reviewable.
const invisible = /[^\S ]|[\p{Cc}\p{Cf}\uFFFE\uFFFF]/u;

const escapes: R.ReadonlyRecord<string, string> = {
  "\\": "\\\\",
  "'": "\\'",
  '"': '\\"',
  "\n": "\\n",
  "\t": "\\t",
};

/** Text as the content of a `<string>` or `<item>` that reads back as itself. */
export const escapeResource = (text: string): string => {
  const chars = Array.from(text);
  return Arr.join(
    Arr.map(chars, (c, i) => {
      if (i === 0 && (c === "@" || c === "?")) return `\\${c}`;
      // Gradle's merged resources undo `&gt;`, and `]]>` isn't XML.
      if (c === ">" && chars[i - 1] === "]") return unicodeEscape(c);
      if (c === " ") {
        const edge = i === 0 || i === chars.length - 1 || chars[i - 1] === " ";
        return edge ? "\\u0020" : c;
      }
      return Option.getOrElse(R.get(escapes, c), () =>
        // `\u` takes four digits, and joiners shape the emoji around them.
        invisible.test(c) && c.length === 1 && c !== "\u200D" ? unicodeEscape(c) : escapeXml(c),
      );
    }),
    "",
  );
};

/** A format's text for `String.format`, or as it is when it takes no arguments. */
export const formatString = (format: Format, takesArgs: boolean): string =>
  Arr.join(
    Arr.map(format, (segment) =>
      P.isString(segment)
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
const elements: R.ReadonlyRecord<string, string> = {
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
    : Option.getOrElse(R.get(elements, part.name), () => "annotation");
  if (part.kind === "close") return `</${element}>`;
  if (part.name === "br") return "<br>";
  const attributes =
    element === "a"
      ? Option.match(markupOption(part, before, "href"), {
          onNone: () => "",
          onSome: (href) => optionAttribute("href", href),
        })
      : element === "annotation"
        ? `${attribute("name", part.name)}${Arr.join(
            Arr.map(
              Arr.filter(R.toEntries(part.options), ([name]) => /^[A-Za-z][\w-]*$/.test(name)),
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
  holds: (_, message) =>
    !hasAccessors ||
    Arr.every(R.values(message.locales), (each) => Lowering.formatLocale(each) === each.locale),
});
