// Functions beyond the spec's defaults, over `Intl` formatters the platform
// already ships. They live in the `l10n:` namespace, since the spec reserves
// `u:` for its own.
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { BadOperand, UnsupportedOperation } from "../../MessageFormatError";
import * as MessageFunction from "../../MessageFunction";
import { localeDirection } from "../locale";
import { Numeric } from "../options";

const style = Schema.Literals(["long", "short", "narrow"]);

interface ListPart {
  readonly type: string;
  readonly value: string;
}

/**
 * What a list needs in a locale of each direction: how to tell an item that
 * runs the other way, by its first strong character; the isolate it goes in;
 * and what the list starts with then, so that it still runs the locale's way
 * when only its isolated items have strong characters.
 */
const directions = {
  ltr: {
    other:
      /^[^\p{L}\u061C\u200E\u200F]*(?=[\u0590-\u08FF\u200F\uFB1D-\uFDFF\uFE70-\uFEFF\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}])[\p{L}\u061C\u200F]/u,
    isolate: "\u2067",
    start: [],
  },
  rtl: {
    other:
      /^[^\p{L}\u061C\u200E\u200F]*(?![\u0590-\u08FF\u200F\uFB1D-\uFDFF\uFE70-\uFEFF\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}])[\p{L}\u200E]/u,
    isolate: "\u2066",
    start: [{ type: "literal", value: "\u200F" }],
  },
} as const;

/** A list's parts, with each item that runs against the locale in an isolate. */
const isolateItems = (parts: ReadonlyArray<ListPart>, locale: string): ReadonlyArray<ListPart> => {
  const { isolate, other, start } = directions[localeDirection(locale) === "rtl" ? "rtl" : "ltr"];
  const isOther = (part: ListPart) => part.type === "element" && other.test(part.value);
  if (parts.length < 2 || !Array.some(parts, isOther)) return parts;
  return [
    ...start,
    ...Array.flatMap(parts, (part) =>
      isOther(part)
        ? [
            { type: "bidiIsolation", value: isolate },
            part,
            { type: "bidiIsolation", value: "\u2069" },
          ]
        : [part],
    ),
  ];
};

/**
 * `:l10n:list`: formats an array of strings as a list, "Ana, Ben and Cy",
 * with `Intl.ListFormat`. Unless the message has no bidi isolates, an item
 * that runs the other way from the locale goes in one. It doesn't select.
 */
export const list = MessageFunction.make({
  name: "l10n:list",
  operand: Schema.Array(Schema.String),
  options: {
    type: Schema.Literals(["conjunction", "disjunction", "unit"]),
    style,
  },
  resolve: ({ context, operand, options }) =>
    Result.succeed({
      type: "l10n:list",
      locale: context.locale,
      dir: "auto",
      value: operand,
      options,
      format: Option.some(() =>
        Result.mapError(
          context.intl.listFormat(context.locale, options),
          () => new UnsupportedOperation({ function: "l10n:list", operation: "these options" }),
        ).pipe(
          Result.map((format) => {
            const items = format.formatToParts(operand);
            const parts =
              context.bidiIsolation === "none" ? items : isolateItems(items, context.locale);
            return {
              type: "l10n:list",
              value: Array.join(
                Array.map(parts, (part) => part.value),
                "",
              ),
              parts,
            };
          }),
        ),
      ),
      select: Option.none(),
    }),
});

/**
 * `:l10n:relativeTime`: formats a number of `unit`s from now, "in 3 days"
 * or "3 days ago", with `Intl.RelativeTimeFormat`. `unit` is required, and
 * `numeric=auto` allows "tomorrow". It doesn't select.
 */
export const relativeTime = MessageFunction.make({
  name: "l10n:relativeTime",
  operand: Numeric,
  options: {
    unit: Schema.Literals(["year", "quarter", "month", "week", "day", "hour", "minute", "second"]),
    numeric: Schema.Literals(["always", "auto"]),
    style,
  },
  resolve: ({ context, operand, options }) => {
    const { unit, ...format } = options;
    if (unit === undefined) return Result.fail(new BadOperand({ function: "l10n:relativeTime" }));
    return Result.succeed({
      type: "l10n:relativeTime",
      locale: context.locale,
      dir: localeDirection(context.locale),
      value: operand,
      options,
      format: Option.some(() =>
        Result.mapError(
          context.intl.relativeTimeFormat(context.locale, format),
          () =>
            new UnsupportedOperation({
              function: "l10n:relativeTime",
              operation: "these options",
            }),
        ).pipe(
          Result.map((formatter) => {
            const parts = formatter.formatToParts(operand, unit);
            return {
              type: "l10n:relativeTime",
              value: Array.join(
                Array.map(parts, (part) => part.value),
                "",
              ),
              parts,
            };
          }),
        ),
      ),
      select: Option.none(),
    });
  },
});
