// MessageFormat 1's number, date and time styles as MessageFormat 2
// functions, with `intl-messageformat`'s meaning for the named ones.
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import * as Str from "effect/String";

/** A function and its options, and how what it formats differs, if it does. */
export interface Styled {
  readonly name: string;
  readonly options: R.ReadonlyRecord<string, string>;
  readonly differs?: string;
}

const styled = (name: string, options: R.ReadonlyRecord<string, string> = {}): Styled => ({
  name,
  options,
});

const named: R.ReadonlyRecord<"number" | "date" | "time", R.ReadonlyRecord<string, Styled>> = {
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
  readonly options?: R.ReadonlyRecord<string, string>;
}

const stems: R.ReadonlyRecord<string, Stem> = {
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
    R.get(stems, token),
    Option.map(Option.fromNullishOr(fractionStem.exec(token)), ([, zeros = "", hashes = ""]) => ({
      options: {
        minimumFractionDigits: String(zeros.length),
        maximumFractionDigits: String(zeros.length + hashes.length),
      },
    })),
    Option.map(Option.fromNullishOr(currencyStem.exec(token)), ([, currency = ""]) => ({
      name: "currency",
      options: { currency },
    })),
  ]);

/** `:currency` has one digit count where `:number` has two, so only an exact count converts. */
const currencyDigits = (
  options: R.ReadonlyRecord<string, string>,
): Option.Option<R.ReadonlyRecord<string, string>> => {
  const { minimumFractionDigits: minimum, maximumFractionDigits: maximum, ...rest } = options;
  if (maximum === undefined) return Option.some(rest);
  return (minimum ?? "0") === maximum
    ? Option.some({ ...rest, fractionDigits: maximum })
    : Option.none();
};

const numberSkeleton = (skeleton: string): Option.Option<Styled> =>
  Option.flatMap(
    Option.all(Arr.map(Arr.filter(skeleton.split(/\s+/), Str.isNonEmpty), stemOf)),
    (found) => {
      const names = Arr.getSomes(Arr.map(found, ({ name }) => Option.fromUndefinedOr(name)));
      const options = Arr.reduce(found, R.empty<string, string>(), (all, stem) => ({
        ...all,
        ...stem.options,
      }));
      const [name = "number", ...others] = names;
      if (Arr.isReadonlyArrayNonEmpty(others)) return Option.none();
      return Option.map(
        name === "currency" ? currencyDigits(options) : Option.some(options),
        (given) => styled(name, given),
      );
    },
  );

// The skeletons whose fields MessageFormat 2 names, at each of its lengths.
const months = { M: "short", MMM: "medium", MMMM: "long" } as const;

const dateSkeletons: R.ReadonlyRecord<string, Styled> = R.fromEntries([
  ...Arr.flatMap(R.toEntries(months), ([month, length]) => [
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
): Option.Option<Styled> => {
  if (!style.startsWith("::")) return R.get(named[kind], style);
  const skeleton = Str.trim(style.slice(2));
  return kind === "number" ? numberSkeleton(skeleton) : R.get(dateSkeletons, skeleton);
};
