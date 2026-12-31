// The date and time functions' options as an ICU skeleton, which both
// platforms turn into a locale's pattern as `Intl.DateTimeFormat` does.
import * as Array from "effect/Array";
import type * as Data from "effect/Data";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import { literalOr } from "./numbers";
import { Value } from "./values";

/** The skeleton for date fields (`year-month-day`) at a length. */
const fields = (set: string, size: string): string => {
  const names = set.split("-");
  const has = (name: string) => Array.contains(names, name);
  return Array.join(
    [
      has("year") ? "y" : "",
      has("month") ? (size === "short" ? "M" : size === "medium" ? "MMM" : "MMMM") : "",
      has("day") ? "d" : "",
      has("weekday") ? (size === "long" ? "EEEE" : "EEE") : "",
    ],
    "",
  );
};

/** The skeleton of a `:date`, `:time` or `:datetime` call, such as `yMMMdjmm`. */
export const dateSkeleton = (value: Data.TaggedEnum.Value<Value, "Call">): string => {
  const lit = (name: string, fallback = "") => literalOr(value.options, name, fallback);
  const hour12 = lit("hour12");
  const time = (precision: string) =>
    `${hour12 === "true" ? "h" : hour12 === "false" ? "H" : "j"}${precision === "hour" ? "" : "mm"}${precision === "second" ? "ss" : ""}`;
  const zone = Match.value(lit("timeZoneStyle")).pipe(
    Match.when("long", () => "zzzz"),
    Match.when("short", () => "z"),
    Match.orElse(() => ""),
  );
  return Match.value(value.fn).pipe(
    Match.when("date", () => fields(lit("fields", "year-month-day"), lit("length", "medium"))),
    Match.when("time", () => `${time(lit("precision", "minute"))}${zone}`),
    Match.orElse(
      () =>
        `${fields(lit("dateFields", "year-month-day"), lit("dateLength", "medium"))}${time(lit("timePrecision", "minute"))}${zone}`,
    ),
  );
};

const literalOffset = /T.*?(Z|[+-]\d\d:\d\d)$/;

/** The zone `timeZone=input` stands for: the offset a date's literal names, or UTC. */
export const inputZone = (value: Value): string =>
  Value.$match(value, {
    Literal: ({ text }) => {
      const offset = literalOffset.exec(text)?.[1];
      return offset === undefined || offset === "Z" ? "UTC" : offset;
    },
    Param: () => "UTC",
    Fallback: () => "UTC",
    Call: ({ operand }) => Option.match(operand, { onNone: () => "UTC", onSome: inputZone }),
  });
