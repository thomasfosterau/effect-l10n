import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { BadOperand, BadOption, type FunctionError } from "../../MessageFormatError";
import * as MessageFunction from "../../MessageFunction";
import type { MessageValue, ResolvedOptions } from "../../MessageValue";
import { localeDirection } from "../locale";
import { BooleanOption } from "../options";

// The spec's date/time literal. Without a time it means midnight, and without
// an offset it is local ("floating") time.
const dateTimeLiteral =
  /^(?!0000)\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))?)?$/;

/** A date/time operand: a `Date`, a timestamp in milliseconds or a date/time literal. */
const DateTimeOperand = Schema.Union([
  Schema.Date,
  Schema.Finite,
  Schema.String.check(Schema.isPattern(dateTimeLiteral, { identifier: "DateTimeLiteral" })),
]);

const literalOffset = /(Z|[+-]\d{2}:\d{2})$/;

/**
 * The instant an operand names, if it names a real one (not 2006-02-31). A
 * literal without an offset is the time on the clock in `zone`, or on the
 * host's without one.
 */
const instant = (
  operand: typeof DateTimeOperand.Type,
  zone: Option.Option<string>,
): Option.Option<Date> => {
  if (!Predicate.isString(operand)) return Option.map(DateTime.make(operand), DateTime.toDateUtc);
  const literal = operand.includes("T") ? operand : `${operand}T00:00:00`;
  const found: Option.Option<DateTime.DateTime> = literalOffset.test(literal)
    ? DateTime.make(literal)
    : Option.match(zone, {
        onNone: () => DateTime.make(literal),
        onSome: (timeZone) =>
          DateTime.makeZoned(`${literal}Z`, { timeZone, adjustForTimeZone: true }),
      });
  return Option.map(found, DateTime.toDateUtc);
};

const fields = Schema.Literals([
  "weekday",
  "day-weekday",
  "month-day",
  "month-day-weekday",
  "year-month-day",
  "year-month-day-weekday",
]);
const length = Schema.Literals(["long", "medium", "short"]);
const precision = Schema.Literals(["hour", "minute", "second"]);
const timeZoneStyle = Schema.Literals(["long", "short"]);

const overrides = {
  timeZone: Schema.String,
  calendar: Schema.String.check(
    Schema.isPattern(/^[a-z0-9]{3,8}(?:-[a-z0-9]{3,8})*$/, { identifier: "CalendarIdentifier" }),
  ),
};

type Fields = typeof fields.Type;
type Length = typeof length.Type;
type Precision = typeof precision.Type;

const dateFormat = (set: Fields, size: Length): Intl.DateTimeFormatOptions => {
  const names = set.split("-");
  const has = (name: string) => Array.contains(names, name);
  return {
    year: has("year") ? "numeric" : undefined,
    month: has("month")
      ? size === "short"
        ? "numeric"
        : size === "medium"
          ? "short"
          : "long"
      : undefined,
    day: has("day") ? "numeric" : undefined,
    weekday: has("weekday") ? (size === "long" ? "long" : "short") : undefined,
  };
};

const timeFormat = (size: Precision): Intl.DateTimeFormatOptions => ({
  hour: "numeric",
  minute: size === "hour" ? undefined : "2-digit",
  second: size === "second" ? "2-digit" : undefined,
});

interface Overrides {
  readonly timeZone?: string;
  readonly calendar?: string;
  readonly hour12?: BooleanOption;
  readonly timeZoneStyle?: typeof timeZoneStyle.Type;
}

const inputTimeZone = (operand: typeof DateTimeOperand.Type): string => {
  if (!Predicate.isString(operand)) return "UTC";
  const offset = literalOffset.exec(operand)?.[1];
  return offset === undefined || offset === "Z" ? "UTC" : offset;
};

/** The zone a literal without an offset is in, unless it is the host's. */
const floatingZone = (
  context: MessageFunction.FunctionContext,
  options: Overrides,
): Option.Option<string> =>
  options.timeZone === "input" ? Option.some("UTC") : Option.fromUndefinedOr(context.timeZone);

const overrideFormat = (
  context: MessageFunction.FunctionContext,
  options: Overrides,
  operand: typeof DateTimeOperand.Type,
): Intl.DateTimeFormatOptions => ({
  timeZone:
    options.timeZone === "input" ? inputTimeZone(operand) : (options.timeZone ?? context.timeZone),
  calendar: options.calendar,
  hour12: options.hour12,
  timeZoneName: options.timeZoneStyle,
});

const dateTimeValue = (
  name: string,
  context: MessageFunction.FunctionContext,
  operand: typeof DateTimeOperand.Type,
  options: Overrides & ResolvedOptions,
  format: Intl.DateTimeFormatOptions,
): Result.Result<MessageValue, FunctionError> =>
  Result.flatMap(
    Result.fromOption(
      instant(operand, floatingZone(context, options)),
      () => new BadOperand({ function: name }),
    ),
    (value) => dateTimeFormat(name, context, operand, value, options, format),
  );

const dateTimeFormat = (
  name: string,
  context: MessageFunction.FunctionContext,
  operand: typeof DateTimeOperand.Type,
  value: Date,
  options: Overrides & ResolvedOptions,
  format: Intl.DateTimeFormatOptions,
): Result.Result<MessageValue, FunctionError> =>
  Result.map(
    Result.mapError(
      context.intl.dateTimeFormat(context.locale, {
        ...format,
        ...overrideFormat(context, options, operand),
      }),
      // Intl rejects only the free-form time zone and calendar options.
      () => new BadOption({ function: name, option: "timeZone" }),
    ),
    (formatter) => ({
      type: "datetime",
      locale: context.locale,
      dir: localeDirection(context.locale),
      value: operand,
      options,
      format: Option.some(() => {
        const parts = formatter.formatToParts(value);
        return Result.succeed({
          type: "datetime",
          value: Array.join(
            Array.map(parts, (part) => part.value),
            "",
          ),
          parts,
        });
      }),
      select: Option.none(),
    }),
  );

const inherit = ["timeZone", "calendar", "hour12"] as const;

/** `:datetime` (draft): formats a date and a time. */
export const datetime = MessageFunction.make({
  name: "datetime",
  status: "draft",
  operand: DateTimeOperand,
  options: {
    dateFields: fields,
    dateLength: length,
    timePrecision: precision,
    timeZoneStyle,
    hour12: BooleanOption,
    ...overrides,
  },
  literal: ["dateFields", "dateLength", "timePrecision", "timeZoneStyle"],
  inherit,
  resolve: ({ context, operand, options }) =>
    dateTimeValue("datetime", context, operand, options, {
      ...dateFormat(options.dateFields ?? "year-month-day", options.dateLength ?? "medium"),
      ...timeFormat(options.timePrecision ?? "minute"),
    }),
});

/** `:date` (draft): formats a date. */
export const date = MessageFunction.make({
  name: "date",
  status: "draft",
  operand: DateTimeOperand,
  options: { fields, length, ...overrides },
  literal: ["fields", "length"],
  inherit: ["timeZone", "calendar"],
  resolve: ({ context, operand, options }) =>
    dateTimeValue(
      "date",
      context,
      operand,
      options,
      dateFormat(options.fields ?? "year-month-day", options.length ?? "medium"),
    ),
});

/** `:time` (draft): formats a time. */
export const time = MessageFunction.make({
  name: "time",
  status: "draft",
  operand: DateTimeOperand,
  options: { precision, timeZoneStyle, hour12: BooleanOption, ...overrides },
  literal: ["precision", "timeZoneStyle"],
  inherit,
  resolve: ({ context, operand, options }) =>
    dateTimeValue("time", context, operand, options, timeFormat(options.precision ?? "minute")),
});
