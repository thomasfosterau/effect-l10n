// Resource strings as Foundation format strings (`%1$@`), and markup as
// Markdown for `AttributedString(markdown:)`.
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

/** How markup becomes text: dropped, or Markdown. */
export type MarkupMode = "strip" | "markdown";

/** A format as Foundation reads it. */
export const formatString = (format: Format): string =>
  Array.join(
    Array.map(format, (segment) =>
      Predicate.isString(segment) ? segment.replaceAll("%", "%%") : `%${segment.arg}$@`,
    ),
    "",
  );

const escapeMarkdown = (text: string): string => text.replaceAll(/[\\`*_[\]~]/g, "\\$&");

const markdown: Record.ReadonlyRecord<string, readonly [string, string]> = {
  b: ["**", "**"],
  strong: ["**", "**"],
  i: ["*", "*"],
  em: ["*", "*"],
  s: ["~~", "~~"],
  del: ["~~", "~~"],
  code: ["`", "`"],
};

const isLink = (part: DataModel.Markup) => part.name === "a" || part.name === "link";

/** Markup as Markdown; a link's close reads the `href` of the open before it. */
const markdownOf = (part: DataModel.Markup, before: DataModel.Pattern): string => {
  if (part.kind === "standalone") return "";
  if (isLink(part)) {
    if (part.kind === "open") return "[";
    return Option.match(markupOption(part, before, "href"), {
      onNone: () => "]()",
      onSome: (h) => (h.type === "literal" ? `](${h.value.replaceAll(")", "%29")})` : "]()"),
    });
  }
  return Option.match(Record.get(markdown, part.name), {
    onNone: () => "",
    onSome: ([open, close]) => (part.kind === "open" ? open : close),
  });
};

const same = (text: string): string => text;

/**
 * How the Apple target writes messages into its resources. `deferred` is
 * whether a `LocalizedStringResource` reads them too.
 */
export const resourceOptions = (
  options: { readonly bidiIsolation: "default" | "none"; readonly markup: MarkupMode },
  deferred: boolean,
): ResourceOptions => ({
  bidiIsolation: options.bidiIsolation,
  text: options.markup === "markdown" ? escapeMarkdown : same,
  value: same,
  markup: options.markup === "markdown" ? markdownOf : () => "",
  // Apple's plural rules read an integer count. For a `LocalizedStringResource`
  // they are those of the locale it is shown in, whose text may be in another
  // language, so the accessor decides for a message with such a text.
  holds: (selector, message) => !selector.digits && !(deferred && crossesLanguages(message)),
});
