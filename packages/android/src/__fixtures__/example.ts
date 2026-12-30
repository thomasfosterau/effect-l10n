// What `examples/android` checks: the cases of the app's messages, a message
// for each way a value is formatted, and text that has to be escaped.
import type { Inputs } from "@thomasfosterau/effect-l10n/compiler/internal/native";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as R from "effect/Record";
import type { Source } from "@thomasfosterau/effect-l10n/compiler/Testing";

/** A message, and the parameters it is checked with. */
export interface Sample extends Source {
  readonly cases: ReadonlyArray<Inputs>;
}

const when = DateTime.toDateUtc(DateTime.makeUnsafe("2026-03-14T12:34:56Z"));

const names = Arr.map(
  [["Ana"], ["Ana", "Ben"], ["Ana", "Ben", "Cy", "Dee"], ["سارة", "Ana", "نور"], ["12", "نور"]],
  (each) => ({
    names: each,
  }),
);
const spans = Arr.map([-1234, -3, -2, -1, 0, 1, 1.5, 2, 5, 11, 21], (n) => ({ n }));

/** The parameters each of the app's messages is checked with. */
export const cases: R.ReadonlyRecord<string, ReadonlyArray<Inputs>> = {
  greeting: [{ name: "Ana" }, { name: "سارة" }, { name: "100% %1$s <b>" }],
  "basket.items": Arr.map([0, 1, 2, 3, 5, 11, 22, 100, 1234, 1_000_000], (count) => ({ count })),
  "basket.total": [{ amount: 1234.5, when }],
  // Only in English, whose plurals and dates it has in every language.
  "basket.added": Arr.map([0, 1, 2, 21], (count) => ({ count, when })),
  "party.invite": Arr.flatMap(["female", "male", "other"], (gender) =>
    Arr.map([1, 2, 5, 22], (guests) => ({ host: "Sam", gender, guests })),
  ),
  "download.progress": [{ done: 0.25 }],
  "photos.saved": Arr.map([0, 0.01, 0.0149, 0.015, 0.02, 0.05, 0.07, 0.22, 1, 1.005], (part) => ({
    part,
  })),
  "race.place": Arr.map([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111], (place) => ({ place })),
  "guests.coming": names,
  "guests.either": names,
  "guests.short": names,
  "guests.narrow": names,
  "reminder.due": spans,
  "reminder.weeks": spans,
  "reminder.quarter": spans,
  "trip.distance": Arr.map([0, 0.5, 1, 1.04, 1.5, 2, 5.25, 21], (km) => ({ km })),
};

const locales = ["en", "de", "ar", "pl", "ja"];

const everywhere = (id: string, text: string, each: ReadonlyArray<Inputs>): Sample => ({
  id,
  locales: R.fromEntries(Arr.map(locales, (locale) => [locale, text] as const)),
  cases: each,
});

const numbers = Arr.map([0, -0, 1, -1, 0.004, -0.004, 1234.5678, -98765.4321, 1e15], (n) => ({
  n,
}));

const numberOptions: ReadonlyArray<string> = [
  "",
  "signDisplay=always",
  "signDisplay=exceptZero maximumFractionDigits=2",
  "signDisplay=never",
  "useGrouping=never",
  "minimumIntegerDigits=3 maximumFractionDigits=1",
  "minimumSignificantDigits=2 maximumSignificantDigits=3",
  "maximumFractionDigits=2 roundingIncrement=5 minimumFractionDigits=2",
  "maximumFractionDigits=0 roundingMode=ceil",
  "maximumFractionDigits=0 roundingMode=floor",
  "maximumFractionDigits=0 roundingMode=expand",
  "maximumFractionDigits=0 roundingMode=trunc",
  "maximumFractionDigits=0 roundingMode=halfEven",
  "maximumFractionDigits=0 roundingMode=halfTrunc",
];

const currencyOptions: ReadonlyArray<string> = [
  "currency=USD",
  "currency=JPY",
  "currency=EUR currencyDisplay=code",
  "currency=EUR currencyDisplay=name",
  "currency=CAD currencyDisplay=narrowSymbol",
  "currency=CAD currencyDisplay=never",
  "currency=USD currencySign=accounting",
  "currency=USD fractionDigits=0",
  "currency=$code",
];

const units: ReadonlyArray<string> = [
  "unit=kilometer",
  "unit=kilometer unitDisplay=long",
  "unit=kilometer-per-hour unitDisplay=narrow",
  "unit=celsius signDisplay=always",
  "unit=gigabyte unitDisplay=long maximumFractionDigits=1",
  "unit=day unitDisplay=long",
];

const times: ReadonlyArray<string> = [
  "datetime",
  "datetime dateLength=long timePrecision=second",
  "datetime dateFields=month-day-weekday dateLength=long timeZoneStyle=short timeZone=|Asia/Tokyo|",
  "date fields=year-month-day-weekday length=long",
  "date length=short",
  "date calendar=buddhist",
  "date calendar=islamic-umalqura length=long",
  "time",
  "time precision=hour",
  "time hour12=true timeZone=|Europe/Paris|",
  "time hour12=false timeZone=|+09:30|",
  "time timeZone=$zone",
];

const literals: ReadonlyArray<string> = [
  "|2026-01-02T15:04:06| :time timeZone=input",
  "|2026-01-02T15:04:06+09:00| :time timeZone=input",
  "|2026-01-02T15:04:06Z| :datetime",
  "|2026-01-02| :date",
  "|0987-01-02| :date",
];

const group = (
  id: string,
  options: ReadonlyArray<string>,
  text: (options: string) => string,
  each: ReadonlyArray<Inputs>,
): ReadonlyArray<Sample> =>
  Arr.map(options, (o, i) => everywhere(`${id}.${id}${i}`, text(o), each));

/** A message for each way of formatting a value, in every locale. */
export const checks: ReadonlyArray<Sample> = [
  ...group("number", numberOptions, (o) => `{$n :number ${o}}`, numbers),
  ...group("integer", ["", "signDisplay=always"], (o) => `{$n :integer ${o}}`, [
    { n: 0 },
    { n: -1234 },
    { n: 2_147_483_647 },
  ]),
  ...group(
    "percent",
    ["", "maximumFractionDigits=1", "signDisplay=always"],
    (o) => `{$n :percent ${o}}`,
    numbers,
  ),
  ...group(
    "currency",
    currencyOptions,
    (o) => `{$n :currency ${o}}`,
    Arr.map(numbers, (each) => ({ ...each, code: "gbp" })),
  ),
  ...group("unit", units, (o) => `{$n :unit ${o}}`, numbers),
  ...group("time", times, (o) => `{$when :${o}}`, [
    { when, zone: "America/New_York" },
    { when: DateTime.toDateUtc(DateTime.makeUnsafe("2026-07-01T00:00:00Z")), zone: "Asia/Kolkata" },
  ]),
  ...group("literal", literals, (o) => `{${o}}`, [{}]),
  // Classes the accessors use, hidden by an object of the same name.
  everywhere("string.instant", "{$text :string} {$when :date}", [{ text: "a", when }]),
  everywhere("list.r", "{$names :l10n:list} {$res} {$when2} {$n :number}", [
    { names: ["a", "b"], res: "c", when2: "d", n: 1 },
  ]),
  everywhere(
    "decision.exact",
    ".input {$n :number select=exact} .match $n 1 {{one}} -2 {{minus two}} 1.5 {{one and a half}} * {{{$n}}}",
    Arr.map([1, -2, 1.5, 3], (n) => ({ n })),
  ),
  everywhere(
    "decision.accents",
    ".input {$name :string} .match $name |é| {{e acute}} |*| {{star}} |a/b| {{slash}} * {{{$name}}}",
    Arr.map(["é", "e\u0301", "*", "a/b", "x"], (name) => ({ name })),
  ),
  everywhere(
    "decision.fractions",
    ".input {$n :number} .match $n one {{one {$n}}} two {{two {$n}}} few {{few {$n}}} many {{many {$n}}} * {{other {$n}}}",
    Arr.map([0, 1, 1.5, 2, 3, 5, 0.5, 11, 1_000_000], (n) => ({ n })),
  ),
  everywhere("spaces", " {$a} 100%  {$a}\n\t{$a} ", [{ a: "x" }]),
];

const awkward: ReadonlyArray<string> = [
  "'",
  '"',
  "\\",
  "@",
  "?",
  "#",
  "%",
  "%1$s",
  "%%",
  "&",
  "<",
  ">",
  "&amp;",
  "<b>",
  "]]>",
  " ",
  "  ",
  "\n",
  "\t",
  "\r\n",
  "\u00A0",
  "\u202F",
  "\u3000",
  "\u2028",
  "\u200B",
  "\u200F",
  "\u0001",
  "\u007F",
  "\uFEFF",
  "\uFFFE",
  "\\n",
  "\\u0041",
  "$name",
  "${name}",
  "é",
  "e\u0301",
  "👨‍👩‍👧",
  "日本",
  "سارة",
  "a",
  "1",
  "@string/app_name",
  "?attr/x",
  "@null",
  "<!--",
  "-->",
  "'''",
  '"a  b"',
];

/** A repeatable run of numbers in [0, 1): a linear congruential generator. */
const random = (seed: number) => (at: number) =>
  Arr.reduce(
    Arr.range(0, at % 7),
    (seed * 7919 + at * 104_729) % 2_147_483_647,
    (x) => (x * 48_271) % 2_147_483_647,
  ) / 2_147_483_647;

/** Text of a few awkward pieces, for a seed. */
export const awkwardText = (seed: number): string => {
  const next = random(seed + 1);
  return Arr.join(
    Arr.map(
      Arr.range(0, Math.floor(next(0) * 5)),
      (i) => awkward[Math.floor(next(i + 1) * awkward.length)] ?? "",
    ),
    "",
  );
};

/** Text as a MessageFormat pattern. */
export const patternOf = (text: string): string => `{{${text.replaceAll(/[\\{}|]/g, "\\$&")}}}`;

/** Awkward text on its own, and around an argument. */
export const escapes: ReadonlyArray<Sample> = [
  ...Arr.map(awkward, (text, i): Sample => ({
    id: `piece${i}`,
    locales: { en: patternOf(text) },
    cases: [{}],
  })),
  ...Arr.map(Arr.range(0, 150), (seed): Sample => {
    const text = patternOf(awkwardText(seed));
    return seed % 2 === 0
      ? { id: `text${seed}`, locales: { en: text }, cases: [{}] }
      : {
          id: `argument${seed}`,
          locales: { en: text.replace(/\}\}$/, "{$value}}}") },
          cases: [{ value: awkwardText(seed + 1000) }],
        };
  }),
];
