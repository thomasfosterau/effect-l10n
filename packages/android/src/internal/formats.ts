// How each locale writes a formatted value, read from `Intl` when the code is
// generated, for platforms that share no formatter of their own: patterns for
// the number, its digits and separators, and a date's fields and names.
import {
  type Call,
  dateSkeleton,
  isNumeric,
  isTemporal,
  literalOr,
  numberOptionsOf,
  OptionValue,
  type Types,
  Value,
} from "@thomasfosterau/effect-l10n/compiler/internal/native";
import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as DateTime from "effect/DateTime";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Struct from "effect/Struct";

/** One way of formatting a value, the same in every locale. */
export type Format = Data.TaggedEnum<{
  Number: {
    readonly options: Intl.NumberFormatOptions;
    /** Whether the currency is left out, as `currencyDisplay=never` asks. */
    readonly hidesCurrency: boolean;
  };
  Date: { readonly skeleton: string; readonly calendar: string };
}>;
export const Format = Data.taggedEnum<Format>();

/** A number without a function or options of its own. */
export const plain = Format.Number({ options: {}, hidesCurrency: false });

const formatOfCall = (types: Types, call: Call): Option.Option<Format> => {
  const isList = Option.exists(
    call.operand,
    (operand) => Value.$is("Param")(operand) && types[operand.name] === "list",
  );
  if (isList) return Option.none();
  if (call.fn === "l10n:relativeTime") return Option.some(plain);
  if (isTemporal(call.fn)) {
    return Option.some(
      Format.Date({
        skeleton: dateSkeleton(call),
        calendar: literalOr(call.options, "calendar", ""),
      }),
    );
  }
  return isNumeric(call.fn)
    ? Option.some(
        Format.Number({
          options: numberOptionsOf(call),
          hidesCurrency: literalOr(call.options, "currencyDisplay", "") === "never",
        }),
      )
    : Option.none();
};

/** How a value is formatted, unless it is shown as text. */
export const formatOf = (types: Types, value: Value): Option.Option<Format> =>
  Value.$match(value, {
    Literal: () => Option.none(),
    Fallback: () => Option.none(),
    Param: ({ name }) =>
      types[name] === "integer" || types[name] === "number" ? Option.some(plain) : Option.none(),
    Call: (call) => formatOfCall(types, call),
  });

/** Whether a call's currency is only known at run time. */
export const hasVariableCurrency = (call: Call): boolean =>
  OptionValue.$is("Variable")(call.options["currency"]);

/** What a pattern has in place of the number. */
const placeholder = "{0}";

/** A number's text for each sign, with `{0}` for its digits. */
export interface Signs {
  readonly positive: string;
  readonly negative: string;
  readonly zero: string;
  readonly negativeZero: string;
}

/** How a locale writes a number in a format. */
export interface NumberPattern {
  /** By plural category, those that differ from `other` and itself. */
  readonly signs: Record.ReadonlyRecord<string, Signs>;
  readonly decimal: string;
  readonly group: string;
  /** The digits from zero to nine. */
  readonly digits: string;
  readonly notANumber: string;
  /** How many digits are in each group but the last, which has three. */
  readonly groupSize: number;
  /** The fewest integer digits that are grouped. */
  readonly groupedFrom: number;
}

const digitsOf = (locale: string, numberingSystem?: string): string => {
  const format = new Intl.NumberFormat(locale, {
    useGrouping: false,
    numberingSystem,
  });
  return Array.join(
    Array.map(Array.range(0, 9), (digit) => format.format(digit)),
    "",
  );
};

/** Text with a locale's digits as ASCII's. */
const withPlainDigits = (text: string, digits: string): string => {
  const all = globalThis.Array.from(digits);
  return Array.join(
    Array.map(globalThis.Array.from(text), (character) => {
      const index = all.indexOf(character);
      return index === -1 ? character : `${index}`;
    }),
    "",
  );
};

const digitTypes = ["integer", "group", "decimal", "fraction", "nan", "infinity"];
const isDigits = (part: Intl.NumberFormatPart): boolean => Array.contains(digitTypes, part.type);

// Between them these have every category of every locale's rules.
const samples = [1, 2, ...Array.range(3, 200), 0.1, 0.5, 1.1, 1.5, 1000, 100_000, 1_000_000, 0];

const digitOptions = [
  "minimumIntegerDigits",
  "minimumFractionDigits",
  "maximumFractionDigits",
  "minimumSignificantDigits",
  "maximumSignificantDigits",
  "roundingIncrement",
  "roundingMode",
] as const;

/** How a locale writes a number in a format. */
export const numberPattern = (
  locale: string,
  { options, hidesCurrency }: Data.TaggedEnum.Value<Format, "Number">,
): NumberPattern => {
  const digits = digitsOf(locale);
  /** A number's text with its digits replaced by the placeholder. */
  const textOf = (count: number, changes: Intl.NumberFormatOptions = {}): string => {
    const parts = Array.filter(
      new Intl.NumberFormat(locale, { ...options, ...changes }).formatToParts(count),
      (part) =>
        !hidesCurrency ||
        !(part.type === "currency" || (part.type === "literal" && /^\s*$/.test(part.value))),
    );
    return Array.join(
      Array.map(parts, (part, index) =>
        !isDigits(part)
          ? part.value
          : Option.exists(Array.get(parts, index - 1), isDigits)
            ? ""
            : placeholder,
      ),
      "",
    );
  };
  const signsOf = (count: number): Signs => {
    const positive = textOf(count);
    const negative = textOf(-count);
    const unsigned = textOf(count, { signDisplay: "never" });
    const sign = options.signDisplay ?? "auto";
    const hides = sign === "exceptZero" || sign === "never";
    return {
      positive,
      negative,
      zero: hides ? unsigned : positive,
      negativeZero: hides || sign === "negative" ? unsigned : negative,
    };
  };

  const rules = new Intl.PluralRules(locale, Struct.pick(options, digitOptions));
  const shown = new Intl.NumberFormat("en", Struct.pick(options, digitOptions));
  const isPlural = options.style === "unit" || options.currencyDisplay === "name";
  const signs = Record.fromEntries(
    Array.flatMap(isPlural ? rules.resolvedOptions().pluralCategories : ["other"], (category) =>
      Option.toArray(
        Option.map(
          Option.orElse(
            // One that rounds to zero has no sign to read.
            Array.findFirst(
              samples,
              (count) =>
                /[1-9]/.test(shown.format(count)) &&
                (!isPlural || rules.select(count) === category),
            ),
            () => Array.findFirst(samples, (count) => rules.select(count) === category),
          ),
          (count) => [category, signsOf(count)] as const,
        ),
      ),
    ),
  );

  const symbols = new Intl.NumberFormat(locale, {
    ...Struct.pick(options, ["currency", "currencyDisplay", "currencySign"]),
    // A unit changes none of the symbols.
    style: options.style === "unit" ? "decimal" : options.style,
    useGrouping: "always",
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).formatToParts(12_345_678_901.5);
  const symbol = (type: Intl.NumberFormatPartTypes) =>
    Option.match(
      Array.findFirst(symbols, (part) => part.type === type),
      { onNone: () => "", onSome: (part) => part.value },
    );
  const integers = Array.filter(symbols, (part) => part.type === "integer");
  const groups = (count: number) =>
    Array.some(
      new Intl.NumberFormat(
        locale,
        options.useGrouping === undefined ? {} : { useGrouping: options.useGrouping },
      ).formatToParts(count),
      (part) => part.type === "group",
    );
  return {
    signs: Record.filter(
      signs,
      (each, category) => category === "other" || !Equal.equals(each, signs["other"]),
    ),
    decimal: symbol("decimal"),
    group: symbol("group"),
    digits,
    notANumber: Option.match(
      Array.findFirst(
        new Intl.NumberFormat(locale).formatToParts(Number.NaN),
        (part) => part.type === "nan",
      ),
      { onNone: () => "NaN", onSome: (part) => part.value },
    ),
    groupSize: integers.at(-2)?.value.length ?? 3,
    groupedFrom: groups(1234) ? 4 : 5,
  };
};

/** How a locale writes a date or time in a format. */
export interface DatePattern {
  /** The text, with each field's letters in braces: `{d} {MMMM} {y}`. */
  readonly pattern: string;
  readonly months: ReadonlyArray<string>;
  /** From Monday. */
  readonly weekdays: ReadonlyArray<string>;
  /** By hour: morning or afternoon, or a shorter part of the day. */
  readonly periods: ReadonlyArray<string>;
  readonly digits: string;
  /** What the calendar adds to the Gregorian year. */
  readonly yearsAhead: number;
}

/** The first choice whose letters a skeleton has. */
const choose = <A>(skeleton: string, choices: ReadonlyArray<readonly [string, A]>) =>
  choices.find(([letters]) => skeleton.includes(letters))?.[1];

/** `Intl`'s options for a skeleton that `dateSkeleton` makes. */
const dateOptions = (skeleton: string): Intl.DateTimeFormatOptions => ({
  year: choose(skeleton, [["y", "numeric"]]),
  month: choose(skeleton, [
    ["MMMM", "long"],
    ["MMM", "short"],
    ["M", "numeric"],
  ]),
  day: choose(skeleton, [["d", "numeric"]]),
  weekday: choose(skeleton, [
    ["EEEE", "long"],
    ["E", "short"],
  ]),
  hour: choose(skeleton, [
    ["j", "numeric"],
    ["h", "numeric"],
    ["H", "numeric"],
  ]),
  hour12: choose(skeleton, [
    ["h", true],
    ["H", false],
  ]),
  minute: choose(skeleton, [["mm", "2-digit"]]),
  second: choose(skeleton, [["ss", "2-digit"]]),
});

// Every month, weekday and hour, each hour on it and after it.
const dateSamples: ReadonlyArray<Date> = Array.map(Array.range(0, 47), (index) =>
  DateTime.toDateUtc(
    DateTime.makeUnsafe({
      year: 1987 + index,
      month: 1 + (index % 12),
      day: 1 + ((index * 5) % 28),
      hour: index % 24,
      minute: index < 24 ? 0 : 37,
      second: index,
    }),
  ),
);

const padded = (count: number): string => `${count}`.padStart(2, "0");

/** What each field's letters stand for, in ASCII digits. */
const numericFields: Record.ReadonlyRecord<string, (date: Date, yearsAhead: number) => string> = {
  y: (date, ahead) => `${date.getUTCFullYear() + ahead}`,
  yy: (date, ahead) => padded((date.getUTCFullYear() + ahead) % 100),
  M: (date) => `${date.getUTCMonth() + 1}`,
  MM: (date) => padded(date.getUTCMonth() + 1),
  d: (date) => `${date.getUTCDate()}`,
  dd: (date) => padded(date.getUTCDate()),
  H: (date) => `${date.getUTCHours()}`,
  HH: (date) => padded(date.getUTCHours()),
  h: (date) => `${date.getUTCHours() % 12 || 12}`,
  hh: (date) => padded(date.getUTCHours() % 12 || 12),
  K: (date) => `${date.getUTCHours() % 12}`,
  KK: (date) => padded(date.getUTCHours() % 12),
  m: (date) => `${date.getUTCMinutes()}`,
  mm: (date) => padded(date.getUTCMinutes()),
  s: (date) => `${date.getUTCSeconds()}`,
  ss: (date) => padded(date.getUTCSeconds()),
};

/** The fields written in words: their letters, how many there are, and a date's. */
const namedFields = {
  month: { letters: "MMMM", size: 12, indexOf: (date: Date) => date.getUTCMonth() },
  weekday: { letters: "EEEE", size: 7, indexOf: (date: Date) => (date.getUTCDay() + 6) % 7 },
  dayPeriod: { letters: "a", size: 24, indexOf: (date: Date) => date.getUTCHours() },
};

const fieldLetters: Record.ReadonlyRecord<string, string> = {
  year: "y",
  month: "M",
  day: "d",
  hour: "HhK",
  minute: "m",
  second: "s",
};

/** A piece of a date's text: a field's letters, with its names if it has any. */
interface Piece {
  readonly text: string;
  readonly names: Option.Option<{
    readonly type: keyof typeof namedFields;
    readonly all: ReadonlyArray<string>;
  }>;
}

const isNamed = Struct.keys(namedFields);

/** What a part of every sample's text is, if it follows from the sample's fields. */
const pieceOf = (
  type: string,
  values: ReadonlyArray<string>,
  yearsAhead: number,
): Option.Option<Piece> => {
  const first = values[0] ?? "";
  const numeric = Array.findFirst(
    Record.toEntries(numericFields),
    ([letters, write]) =>
      (fieldLetters[type] ?? "").includes(letters.slice(0, 1)) &&
      Array.every(dateSamples, (date, index) => write(date, yearsAhead) === values[index]),
  );
  if (Option.isSome(numeric)) {
    return Option.some({ text: `{${numeric.value[0]}}`, names: Option.none() });
  }
  const named = Array.findFirst(isNamed, (each) => each === type);
  if (Option.isSome(named)) {
    const { letters, size, indexOf } = namedFields[named.value];
    const all = Array.map(
      Array.range(0, size - 1),
      (index) => values[dateSamples.findIndex((date) => indexOf(date) === index)] ?? "",
    );
    return Option.map(
      Option.liftPredicate(all, (names) =>
        Array.every(dateSamples, (date, index) => names[indexOf(date)] === values[index]),
      ),
      (names) => ({
        text: `{${letters}}`,
        names: Option.some({ type: named.value, all: names }),
      }),
    );
  }
  return Option.liftPredicate({ text: first, names: Option.none() }, () =>
    Array.every(values, (value) => value === first),
  );
};

/**
 * How a locale writes a date or time in a format; none when that needs more
 * than the Gregorian fields, as another calendar or a time zone's name does.
 */
export const datePattern = (
  locale: string,
  { skeleton, calendar }: Data.TaggedEnum.Value<Format, "Date">,
): Option.Option<DatePattern> => {
  if (skeleton.includes("z")) return Option.none();
  const format = new Intl.DateTimeFormat(locale, {
    ...dateOptions(skeleton),
    calendar: calendar === "" ? undefined : calendar,
    timeZone: "UTC",
  });
  const resolved = format.resolvedOptions();
  const yearsAhead = resolved.calendar === "buddhist" ? 543 : 0;
  const digits = digitsOf(locale, resolved.numberingSystem);
  const all = Array.map(dateSamples, (date) => format.formatToParts(date));
  const first = all[0] ?? [];
  const isRegular = Array.every(
    all,
    (parts) =>
      parts.length === first.length &&
      Array.every(parts, (part, index) => part.type === first[index]?.type),
  );
  if (!isRegular) return Option.none();
  const pieces = Option.all(
    Array.map(first, ({ type }, index) =>
      pieceOf(
        type,
        Array.map(all, (parts) => {
          // Node's versions disagree on the narrow space around "PM", and only that.
          const text = (parts[index]?.value ?? "").replaceAll("\u202F", " ");
          return type === "literal" ? text : withPlainDigits(text, digits);
        }),
        yearsAhead,
      ),
    ),
  );
  return Option.map(pieces, (found) => {
    const namesOf = (type: string) =>
      Array.flatMap(found, ({ names }) =>
        Option.match(names, {
          onNone: () => [],
          onSome: (each) => (each.type === type ? each.all : []),
        }),
      );
    return {
      pattern: Array.join(
        Array.map(found, ({ text }) => text),
        "",
      ),
      months: namesOf("month"),
      weekdays: namesOf("weekday"),
      periods: namesOf("dayPeriod"),
      digits,
      yearsAhead,
    };
  });
};
