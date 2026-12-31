// MessageFormat 1's number, date and time styles as MessageFormat 2
// functions, with `intl-messageformat`'s meaning for the named ones.
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as String from "effect/String";
import type { Call, Value } from "./model";

const styled = (name: string, options: Call["options"] = {}): Call => ({
  name,
  options,
});

const named: Record.ReadonlyRecord<
  "number" | "date" | "time",
  Record.ReadonlyRecord<string, Call>
> = {
  number: {
    "": styled("number"),
    integer: styled("number", { maximumFractionDigits: "0" }),
    percent: styled("percent"),
  },
  date: {
    "": styled("date", { length: "short" }),
    short: { ...styled("date", { length: "short" }), differs: "the year has all its digits" },
    medium: styled("date"),
    long: styled("date", { length: "long" }),
    full: styled("date", { fields: "year-month-day-weekday", length: "long" }),
  },
  time: {
    "": styled("time", { precision: "second" }),
    short: styled("time"),
    medium: styled("time", { precision: "second" }),
    long: styled("time", { precision: "second", timeZoneStyle: "short" }),
    full: styled("time", { precision: "second", timeZoneStyle: "short" }),
  },
};

/** The part of a number skeleton one of its stems gives: a function, or options. */
interface Stem {
  readonly name?: string;
  readonly options?: Record.ReadonlyRecord<string, string>;
}

const stems: Record.ReadonlyRecord<string, Stem> = {
  percent: { name: "percent" },
  "%": { name: "percent" },
  integer: { options: { maximumFractionDigits: "0" } },
  "precision-integer": { options: { maximumFractionDigits: "0" } },
  ".": { options: { maximumFractionDigits: "0" } },
  "group-off": { options: { useGrouping: "never" } },
  ",_": { options: { useGrouping: "never" } },
  "group-min2": { options: { useGrouping: "min2" } },
  ",?": { options: { useGrouping: "min2" } },
  "group-on-aligned": { options: { useGrouping: "always" } },
  ",!": { options: { useGrouping: "always" } },
  "sign-always": { options: { signDisplay: "always" } },
  "+!": { options: { signDisplay: "always" } },
  "sign-never": { options: { signDisplay: "never" } },
  "+_": { options: { signDisplay: "never" } },
  "sign-except-zero": { options: { signDisplay: "exceptZero" } },
  "+?": { options: { signDisplay: "exceptZero" } },
};

const fractionStem = /^\.(0*)(#*)$/;
const currencyStem = /^currency\/([A-Za-z]{3})$/;

const stemOf = (token: string): Option.Option<Stem> =>
  Option.firstSomeOf([
    Record.get(stems, token),
    Option.map(Option.fromNullishOr(fractionStem.exec(token)), ([, zeros = "", hashes = ""]) => ({
      options: {
        minimumFractionDigits: globalThis.String(zeros.length),
        maximumFractionDigits: globalThis.String(zeros.length + hashes.length),
      },
    })),
    Option.map(Option.fromNullishOr(currencyStem.exec(token)), ([, currency = ""]) => ({
      name: "currency",
      options: { currency },
    })),
  ]);

type Options = Call["options"];

/** `:currency` has one digit count where `:number` has two, so only an exact count converts. */
const currencyDigits = (options: Options): Option.Option<Options> => {
  const { minimumFractionDigits: minimum, maximumFractionDigits: maximum, ...rest } = options;
  if (maximum === undefined) return Option.some(rest);
  return (minimum ?? "0") === maximum
    ? Option.some({ ...rest, fractionDigits: maximum })
    : Option.none();
};

const numberSkeleton = (skeleton: string): Option.Option<Call> =>
  Option.flatMap(
    Option.all(Array.map(Array.filter(skeleton.split(/\s+/), String.isNonEmpty), stemOf)),
    (found) => {
      const names = Array.getSomes(Array.map(found, ({ name }) => Option.fromUndefinedOr(name)));
      const options = Array.reduce(found, Record.empty<string, Value>(), (all, stem) => ({
        ...all,
        ...stem.options,
      }));
      const [name = "number", ...others] = names;
      if (Array.isReadonlyArrayNonEmpty(others)) return Option.none();
      return Option.map(
        name === "currency" ? currencyDigits(options) : Option.some(options),
        (given) => styled(name, given),
      );
    },
  );

// The skeletons whose fields MessageFormat 2 names, at each of its lengths.
const months = { M: "short", MMM: "medium", MMMM: "long" } as const;

const dateSkeletons: Record.ReadonlyRecord<string, Call> = Record.fromEntries([
  ...Array.flatMap(Record.toEntries(months), ([month, length]) => [
    [`${month}d`, styled("date", { fields: "month-day", length })] as const,
    [`y${month}d`, styled("date", { fields: "year-month-day", length })] as const,
  ]),
  ["MMMEd", styled("date", { fields: "month-day-weekday" })],
  ["yMMMEd", styled("date", { fields: "year-month-day-weekday" })],
  ["MMMMEEEEd", styled("date", { fields: "month-day-weekday", length: "long" })],
  ["yMMMMEEEEd", styled("date", { fields: "year-month-day-weekday", length: "long" })],
  ["E", styled("date", { fields: "weekday" })],
  ["EEE", styled("date", { fields: "weekday" })],
  ["EEEE", styled("date", { fields: "weekday", length: "long" })],
  ["j", styled("time", { precision: "hour" })],
  ["jmm", styled("time")],
  ["jmmss", styled("time", { precision: "second" })],
]);

/** The MessageFormat 2 function for an argument's format and style, if there is one. */
export const functionOf = (
  kind: "number" | "date" | "time",
  style: string,
): Option.Option<Call> => {
  if (!style.startsWith("::")) return Record.get(named[kind], style);
  const skeleton = String.trim(style.slice(2));
  return kind === "number" ? numberSkeleton(skeleton) : Record.get(dateSkeletons, skeleton);
};

const numberOptions = [
  "minimumIntegerDigits",
  "minimumFractionDigits",
  "maximumFractionDigits",
  "minimumSignificantDigits",
  "maximumSignificantDigits",
  "signDisplay",
  "useGrouping",
];

const accepted: Record.ReadonlyRecord<string, ReadonlyArray<string>> = {
  decimal: numberOptions,
  percent: numberOptions,
  currency: [...numberOptions, "currency", "currencyDisplay", "currencySign"],
};

const groupings: Record.ReadonlyRecord<string, Options> = {
  true: {},
  auto: {},
  false: { useGrouping: "never" },
  always: { useGrouping: "always" },
  min2: { useGrouping: "min2" },
};

const onlyHas = (options: Options, names: ReadonlyArray<string>): boolean =>
  Array.every(Record.keys(options), (name) => Array.contains(names, name));

const textOf = (options: Options, name: string): Option.Option<string> =>
  Option.filter(Record.get(options, name), Predicate.isString);

/** The function for `Intl.NumberFormat`'s options, if there is one. */
export const numberCall = ({ style = "decimal", ...options }: Options): Option.Option<Call> =>
  Option.gen(function* () {
    const kind = yield* Option.liftPredicate(style, Predicate.isString);
    const names = yield* Record.get(accepted, kind);
    if (!onlyHas(options, names)) return yield* Option.none();
    const { useGrouping = "auto", ...rest } = options;
    const grouping = yield* Option.flatMap(
      Option.liftPredicate(useGrouping, Predicate.isString),
      (value) => Record.get(groupings, value),
    );

    const given = { ...rest, ...grouping };
    if (kind !== "currency") return { name: kind === "percent" ? kind : "number", options: given };
    return { name: kind, options: yield* currencyDigits(given) };
  });

// `Intl.DateTimeFormat`'s fields as a skeleton's letters, in a skeleton's order.
const letters: ReadonlyArray<readonly [string, Record.ReadonlyRecord<string, string>]> = [
  ["year", { numeric: "y" }],
  ["month", { numeric: "M", short: "MMM", long: "MMMM" }],
  ["weekday", { short: "EEE", long: "EEEE" }],
  ["day", { numeric: "d" }],
  ["hour", { numeric: "j", "2-digit": "j" }],
  ["minute", { numeric: "mm", "2-digit": "mm" }],
  ["second", { numeric: "ss", "2-digit": "ss" }],
];

const fieldsCall = (options: Options): Option.Option<Call> => {
  if (
    !onlyHas(
      options,
      Array.map(letters, ([field]) => field),
    )
  )
    return Option.none();
  const given = Array.filter(letters, ([field]) => Record.has(options, field));
  return Option.flatMap(
    Option.all(
      Array.map(given, ([field, widths]) =>
        Option.flatMap(textOf(options, field), (width) => Record.get(widths, width)),
      ),
    ),
    (found) => {
      const skeleton = Array.join(found, "");
      return Option.orElse(Record.get(dateSkeletons, skeleton), () =>
        Record.get(dateSkeletons, skeleton.replace("EEE", "E")),
      );
    },
  );
};

/** `Intl`'s medium date is all numbers in some languages; `:date`'s names the month. */
const localized = { differs: "the month is a word in every language" };

const styleCall = (options: Options): Option.Option<Call> => {
  const date = textOf(options, "dateStyle");
  const time = textOf(options, "timeStyle");
  if (!onlyHas(options, ["dateStyle", "timeStyle"])) return Option.none();
  if (Option.isNone(time)) {
    return Option.flatMap(date, (style) =>
      Option.map(Record.get(named.date, style), (found) =>
        style === "medium" ? { ...found, ...localized } : found,
      ),
    );
  }
  if (Option.isNone(date)) return Record.get(named.time, time.value);
  if (date.value !== "medium") return Option.none();
  if (time.value === "short") return Option.some({ ...styled("datetime"), ...localized });
  return time.value === "medium"
    ? Option.some({ ...styled("datetime", { timePrecision: "second" }), ...localized })
    : Option.none();
};

/** The function for `Intl.DateTimeFormat`'s options, if there is one. */
export const dateTimeCall = (options: Options): Option.Option<Call> => {
  const { timeZone, ...rest } = options;
  const found = Record.isEmptyReadonlyRecord(rest)
    ? Record.get(named.date, "")
    : Option.orElse(styleCall(rest), () => fieldsCall(rest));
  return timeZone === undefined
    ? found
    : Option.map(found, (fn) => ({ ...fn, options: { ...fn.options, timeZone } }));
};

/** The function for `Intl.RelativeTimeFormat`'s options and a unit, if there is one. */
export const relativeTimeCall = (options: Options): Option.Option<Call> =>
  onlyHas(options, ["unit", "numeric", "style"])
    ? Option.map(textOf(options, "unit"), (unit) => ({
        name: "l10n:relativeTime",
        options: { ...options, unit: unit.replace(/s$/, "") },
      }))
    : Option.none();

/** The function for `Intl.ListFormat`'s options, if there is one. */
export const listCall = (options: Options): Option.Option<Call> =>
  onlyHas(options, ["type", "style"]) ? Option.some({ name: "l10n:list", options }) : Option.none();
