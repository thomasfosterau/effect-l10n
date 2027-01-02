// What `examples/android` checks: the cases of the app's messages, a message
// for each way a value is formatted, and text that has to be escaped.
import type { Inputs } from "@thomasfosterau/effect-l10n/compiler/internal/native";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Record from "effect/Record";
import type { Source } from "@thomasfosterau/effect-l10n/compiler/Testing";

/** A message, and the parameters it is checked with. */
export interface Sample extends Source {
  readonly cases: ReadonlyArray<Inputs>;
}

const when = DateTime.toDateUtc(DateTime.makeUnsafe("2026-03-14T12:34:56Z"));

const names = Array.map(
  [["Ana"], ["Ana", "Ben"], ["Ana", "Ben", "Cy", "Dee"], ["سارة", "Ana", "نور"], ["12", "نور"]],
  (each) => ({
    names: each,
  }),
);
const spans = Array.map([-1234, -3, -2, -1, 0, 1, 1.5, 2, 5, 11, 21], (count) => ({ n: count }));

/** The parameters each of the app's messages is checked with. */
export const cases: Record.ReadonlyRecord<string, ReadonlyArray<Inputs>> = {
  greeting: [{ name: "Ana" }, { name: "سارة" }, { name: "100% %1$s <b>" }],
  "basket.items": Array.map([0, 1, 2, 3, 5, 11, 22, 100, 1234, 1_000_000], (count) => ({ count })),
  "basket.total": [{ amount: 1234.5, when }],
  // Only in English, whose plurals and dates it has in every language.
  "basket.added": Array.map([0, 1, 2, 21], (count) => ({ count, when })),
  "party.invite": Array.flatMap(["female", "male", "other"], (gender) =>
    Array.map([1, 2, 5, 22], (guests) => ({ host: "Sam", gender, guests })),
  ),
  "download.progress": [{ done: 0.25 }],
  "photos.saved": Array.map([0, 0.01, 0.0149, 0.015, 0.02, 0.05, 0.07, 0.22, 1, 1.005], (part) => ({
    part,
  })),
  "race.place": Array.map([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111], (place) => ({ place })),
  "guests.coming": names,
  "guests.either": names,
  "guests.short": names,
  "guests.narrow": names,
  "reminder.due": spans,
  "reminder.weeks": spans,
  "reminder.quarter": spans,
  "trip.distance": Array.map([0, 0.5, 1, 1.04, 1.5, 2, 5.25, 21], (km) => ({ km })),
};

const locales = ["en", "de", "ar", "pl", "ja"];

const everywhere = (id: string, text: string, each: ReadonlyArray<Inputs>): Sample => ({
  id,
  locales: Record.fromEntries(Array.map(locales, (locale) => [locale, text] as const)),
  cases: each,
});

/** Text in languages with their own digits, groups, signs, calendars and parts of the day. */
const worldwide = (text: string) =>
  Record.fromEntries(
    Array.map(
      [
        "en",
        "ar-EG",
        "bn",
        "cs",
        "de-CH",
        "es",
        "fr",
        "he",
        "hi",
        "ko",
        "lt",
        "mr",
        "my",
        "pt-PT",
        "sl",
        "sv",
        "th",
        "vi",
        "zh-Hans",
        "zh-Hant",
      ],
      (locale) => [locale, text] as const,
    ),
  );

const numbers = Array.map([0, -0, 1, -1, 0.004, -0.004, 1234.5678, -98765.4321, 1e15], (count) => ({
  n: count,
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
  Array.map(options, (option, index) => everywhere(`${id}.${id}${index}`, text(option), each));

/** A message for each way of formatting a value, in every locale. */
export const checks: ReadonlyArray<Sample> = [
  ...group("number", numberOptions, (output) => `{$n :number ${output}}`, numbers),
  ...group("integer", ["", "signDisplay=always"], (output) => `{$n :integer ${output}}`, [
    { n: 0 },
    { n: -1234 },
    { n: 2_147_483_647 },
  ]),
  ...group(
    "percent",
    ["", "maximumFractionDigits=1", "signDisplay=always"],
    (output) => `{$n :percent ${output}}`,
    numbers,
  ),
  ...group(
    "currency",
    currencyOptions,
    (output) => `{$n :currency ${output}}`,
    Array.map(numbers, (each) => ({ ...each, code: "gbp" })),
  ),
  ...group("unit", units, (output) => `{$n :unit ${output}}`, numbers),
  ...group("time", times, (output) => `{$when :${output}}`, [
    { when, zone: "America/New_York" },
    { when: DateTime.toDateUtc(DateTime.makeUnsafe("2026-07-01T00:00:00Z")), zone: "Asia/Kolkata" },
  ]),
  ...group("literal", literals, (output) => `{${output}}`, [{}]),
  // Classes the accessors use, hidden by an object of the same name.
  everywhere("string.instant", "{$text :string} {$when :date}", [{ text: "a", when }]),
  everywhere("list.r", "{$names :l10n:list} {$res} {$when2} {$n :number}", [
    { names: ["a", "b"], res: "c", when2: "d", n: 1 },
  ]),
  everywhere(
    "decision.exact",
    ".input {$n :number select=exact} .match $n 1 {{one}} -2 {{minus two}} 1.5 {{one and a half}} * {{{$n}}}",
    Array.map([1, -2, 1.5, 3], (count) => ({ n: count })),
  ),
  everywhere(
    "decision.accents",
    ".input {$name :string} .match $name |é| {{e acute}} |*| {{star}} |a/b| {{slash}} * {{{$name}}}",
    Array.map(["é", "e\u0301", "*", "a/b", "x"], (name) => ({ name })),
  ),
  everywhere(
    "decision.fractions",
    ".input {$n :number} .match $n one {{one {$n}}} two {{two {$n}}} few {{few {$n}}} many {{many {$n}}} * {{other {$n}}}",
    Array.map([0, 1, 1.5, 2, 3, 5, 0.5, 11, 1_000_000], (count) => ({ n: count })),
  ),
  everywhere("spaces", " {$a} 100%  {$a}\n\t{$a} ", [{ a: "x" }]),
];

/** What only the Compose Multiplatform target does, and locales that write numbers and dates their own way. */
export const composeChecks: ReadonlyArray<Sample> = [
  ...group(
    "modes",
    [
      "maximumFractionDigits=0 roundingMode=halfCeil",
      "maximumFractionDigits=0 roundingMode=halfFloor",
      "maximumFractionDigits=2 roundingIncrement=25 minimumFractionDigits=2 roundingMode=halfEven",
    ],
    (output) => `{$n :number ${output}}`,
    Array.map([2.5, -2.5, 3.5, 0.5, -0.5, 1.125, 1.375, 99.875], (count) => ({ n: count })),
  ),
  ...group(
    "sizes",
    ["unit=petabyte", "unit=mile-per-hour unitDisplay=long"],
    (output) => `{$n :unit ${output}}`,
    numbers,
  ),
  ...Array.map(
    [
      [
        "numbers",
        "{$n :number} {$n :percent maximumFractionDigits=1} {$n :unit unit=day unitDisplay=long}",
      ],
      ["money", "{$n :currency currency=INR} {$n :currency currency=EUR currencyDisplay=name}"],
    ] as const,
    ([id, text]): Sample => ({
      ...everywhere(`worldwide.${id}`, text, numbers),
      locales: worldwide(text),
    }),
  ),
  ...Array.map(
    [
      ["date", "{$when :date fields=year-month-day-weekday length=long}"],
      ["short", "{$when :date length=short} {$when :date calendar=gregory}"],
      ["time", "{$when :time} {$when :time hour12=true} {$when :time precision=hour}"],
    ] as const,
    ([id, text]): Sample => ({
      ...everywhere(`worldwide.${id}`, text, []),
      locales: worldwide(text),
      cases: Array.map(Array.range(0, 23), (hour) => ({
        when: DateTime.toDateUtc(
          DateTime.makeUnsafe({
            year: 2026,
            month: (hour % 12) + 1,
            day: hour + 1,
            hour,
            minute: 5,
          }),
        ),
      })),
    }),
  ),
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
  Array.reduce(
    Array.range(0, at % 7),
    (seed * 7919 + at * 104_729) % 2_147_483_647,
    (total) => (total * 48_271) % 2_147_483_647,
  ) / 2_147_483_647;

/** Text of a few awkward pieces, for a seed. */
export const awkwardText = (seed: number): string => {
  const next = random(seed + 1);
  return Array.join(
    Array.map(
      Array.range(0, Math.floor(next(0) * 5)),
      (index) => awkward[Math.floor(next(index + 1) * awkward.length)] ?? "",
    ),
    "",
  );
};

/** Text as a MessageFormat pattern. */
export const patternOf = (text: string): string => `{{${text.replaceAll(/[\\{}|]/g, "\\$&")}}}`;

/** Awkward text on its own, and around an argument. */
export const escapes: ReadonlyArray<Sample> = [
  ...Array.map(awkward, (text, index): Sample => ({
    id: `piece${index}`,
    locales: { en: patternOf(text) },
    cases: [{}],
  })),
  ...Array.map(Array.range(0, 150), (seed): Sample => {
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
