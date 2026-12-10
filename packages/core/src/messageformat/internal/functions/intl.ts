// Functions beyond the spec's defaults, over `Intl` formatters the platform
// already ships. They live in the `l10n:` namespace, since the spec reserves
// `u:` for its own.
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { BadOperand, UnsupportedOperation } from "../../MessageFormatError";
import * as MessageFunction from "../../MessageFunction";
import { localeDirection } from "../locale";
import { Numeric } from "../options";

const style = Schema.Literals(["long", "short", "narrow"]);

/**
 * `:l10n:list`: formats an array of strings as a list, "Ana, Ben and Cy",
 * with `Intl.ListFormat`. It doesn't select.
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
            const parts = format.formatToParts(operand);
            return {
              type: "l10n:list",
              value: Arr.join(
                Arr.map(parts, (part) => part.value),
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
              value: Arr.join(
                Arr.map(parts, (part) => part.value),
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
