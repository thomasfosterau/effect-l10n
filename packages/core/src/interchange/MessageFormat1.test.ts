import { assert, describe, expect, it } from "@effect/vitest";
import { createIntl } from "@formatjs/intl";
import { failingSeeds } from "@thomasfosterau/effect-l10n-testing";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as String from "effect/String";
import { Formatter, formatToString } from "../messageformat/Formatter";
import { DraftFunctions, FunctionRegistry } from "../messageformat/FunctionRegistry";
import { parse } from "../messageformat/Parser";
import { serialize } from "../messageformat/Serializer";
import { check } from "../messageformat/Validation";
import { convert } from "./MessageFormat1";

type Values = Record<string, string | number>;

const strong = (chunks: ReadonlyArray<unknown>) => chunks.join("");

// `Intl`'s `format` writes a plain space before "PM" where `formatToParts` has a narrow one.
const spaced = (text: string) => text.replaceAll("\u202f", " ");

/** What formatjs makes of the source, with `<b>` and `<i>` leaving only their text. */
const original = (source: string, locale: string, values: Values): string =>
  createIntl({ locale, timeZone: "UTC", messages: { message: source } }).formatMessage(
    { id: "message" },
    { ...values, b: strong, i: strong },
  );

/** What the converted message gives, written and read back first. */
const converted = Effect.fnUntraced(function* (source: string, locale: string, params: Values) {
  const { message } = yield* convert(source);
  const written = yield* parse(serialize(message));
  const { value, errors } = yield* formatToString(written, {
    locale,
    params,
    bidiIsolation: "none",
    timeZone: "UTC",
  });

  assert.deepStrictEqual(errors, [], source);
  return spaced(value);
});

const counts: ReadonlyArray<Values> = Array.map([0, 1, 2, 3, 5, 11, 21, 1.5, 1234], (count) => ({
  n: count,
}));
/** 4 March 2026, 15:06:07 UTC. */
const when: ReadonlyArray<Values> = [{ d: 1_772_636_767_000 }];

/** Messages, and the values to compare them with. */
const cases: ReadonlyArray<readonly [string, ReadonlyArray<Values>]> = [
  ["Hello, {name}!", [{ name: "Ana" }]],
  ["{ name }{name}", [{ name: "Ana" }]],
  ["a \\ b | c } d > e < f # g", [{}]],
  [".input isn't special here", [{}]],
  // Apostrophes.
  ["It's '{name}' isn''t '{'{name}'}' '' 'x'", [{ name: "Ana" }]],
  ["{n, plural, one {'#' is #} other {'#''s' #}}, '#'", counts],
  ["'<b>'{name}'</b>' '{unclosed", [{ name: "Ana" }]],
  // Plurals.
  ["{n, plural, one {# item} other {# items}}", counts],
  ["{n, plural, =0 {none} =1 {just one} one {# thing} other {# things}} left", counts],
  [
    "{n, plural, offset:1 =0 {nobody} =1 {{name}} one {{name} and # other} other {{name} and # others}}",
    Array.map(counts, (count) => ({ ...count, name: "Ana" })),
  ],
  ["{n, plural, offset:-1 =2 {two} one {one #} other {other #}}", counts],
  ["{n, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}", counts],
  ["{n, selectordinal, offset:1 one {#st} two {#nd} few {#rd} other {#th}}", counts],
  ["{n, plural, one {a} other {b}} {n, plural, one {c #} other {d #}}", counts],
  ["{n, plural, one {a} other {b}} {n, plural, =2 {two} few {few} other {d}}", counts],
  [
    "{n, plural, one {a} other {b}}{n, selectordinal, one {st} two {nd} few {rd} other {th}}",
    counts,
  ],
  ["{n, selectordinal, one {st} other {th}}{n, plural, offset:1 =1 {x} other {#}}", counts],
  // Selects, on their own, in sequence and nested.
  [
    "{g, select, female {She} male {He} other {They}} replied",
    [{ g: "female" }, { g: "male" }, { g: "x" }, { g: "other" }],
  ],
  [
    "{g, select, a {{n, plural, one {A # {name}} other {A #s}}} other {{h, select, b {B #} other {C}}}} end",
    Array.flatMap(["a", "b"], (text) =>
      Array.flatMap(["b", "c"], (h) =>
        Array.map([1, 2], (count) => ({ g: text, h, n: count, name: "Ana" })),
      ),
    ),
  ],
  [
    "{n, plural, one {{g, select, a {#} other {one}}} other {{n, plural, one {never} other {# more}}}}",
    Array.flatMap(["a", "b"], (text) => Array.map([1, 2], (count) => ({ g: text, n: count }))),
  ],
  // Numbers.
  ["{n, number} {n, number, integer} {n, number, percent}", counts],
  ["{n, number, ::currency/EUR} {n, number, ::.00} {n, number, ::.0#}", counts],
  ["{n, number, ::currency/JPY .00} {n, number, ::currency/EUR precision-integer}", counts],
  ["{n, number, ::group-off} {n, number, ::sign-always .0} {n, number, ::percent .0}", counts],
  // Dates and times.
  ["{d, date} {d, date, medium} {d, date, long} {d, date, full}", when],
  ["{d, time} {d, time, short} {d, time, medium} {d, time, long} {d, time, full}", when],
  [
    "{d, date, ::yMMMd} {d, date, ::MMMMd} {d, date, ::yMd} {d, date, ::yMMMMEEEEd} {d, date, ::MMMEd} {d, date, ::EEEE}",
    when,
  ],
  ["{d, time, ::jmm} {d, time, ::jmmss} {d, time, ::j}", when],
  // Tags.
  [
    "<b>Bold {name}</b> and <i>{n, plural, one {<b>#</b> item} other {# items}}</i><br/> 1 < 2",
    Array.map(counts, (count) => ({ ...count, name: "Ana" })),
  ],
];

const locales = ["en", "de", "pl", "ar-EG", "ja"];

describe("a converted message", () => {
  it.layer(
    Formatter.layer.pipe(
      Layer.provide(FunctionRegistry.layer),
      Layer.provide(Layer.succeed(DraftFunctions, true)),
    ),
  )((scoped) => {
    scoped.effect("formats as the original does in formatjs", () =>
      Effect.gen(function* () {
        const samples = Array.flatMap(cases, ([source, values]) =>
          Array.flatMap(locales, (locale) =>
            Array.map(values, (value) => ({ source, locale, value })),
          ),
        );
        const results = yield* Effect.forEach(
          samples,
          ({ source, locale, value }) =>
            Effect.map(converted(source, locale, value), (text) => ({
              source,
              locale,
              value,
              text,
            })),
          { concurrency: 1 },
        );
        assert.deepStrictEqual(
          results,
          Array.map(samples, (sample) => ({
            ...sample,
            text: original(sample.source, sample.locale, sample.value),
          })),
        );
      }),
    );
  });
});

/** What a message converts to, as text. */
const written = (source: string, options?: { readonly tags?: boolean }) =>
  Effect.map(convert(source, options), ({ message }) => serialize(message));

/** Whether a source converts to a message without errors that reads back as it was written. */
const isValid = (source: string) =>
  Effect.flatMap(written(source), (text) =>
    Effect.map(
      Effect.orDie(parse(text)),
      (message) => Array.isReadonlyArrayEmpty(check(message)) && serialize(message) === text,
    ),
  );

describe("conversion", () => {
  it.effect("annotates the argument, and gives the offset a variable of its own", () =>
    Effect.gen(function* () {
      expect(
        yield* written(
          "{who} invited {n, plural, offset:1 =1 {nobody} one {# person} other {# people}}",
        ),
      ).toMatchInlineSnapshot(`
        ".local $n_offset = {$n :offset subtract=1}
        .match $n_offset
        0 {{{$who} invited nobody}}
        one {{{$who} invited {$n_offset} person}}
        * {{{$who} invited {$n_offset} people}}"
      `);
      expect(
        yield* written(
          "{g, select, female {Her {n, plural, one {photo} other {# photos}}} other {Photos}}",
        ),
      ).toMatchInlineSnapshot(`
        ".input {$g :string}
        .input {$n :number}
        .match $g $n
        female one {{Her photo}}
        female * {{Her {$n} photos}}
        * * {{Photos}}"
      `);
    }),
  );

  it.effect("keeps its own variables apart from the message's", () =>
    Effect.gen(function* () {
      const text = yield* written(
        "{n_offset} {n, plural, offset:1 one {one} other {#}} {n, selectordinal, offset:1 one {#st} other {#th}}",
      );
      expect(text).toMatchInlineSnapshot(`
        ".local $n_offset_ = {$n :offset subtract=1}
        .local $n_offset__ = {$n :offset subtract=1}
        .local $n_ordinal = {$n_offset__ :number select=ordinal}
        .match $n_offset_ $n_ordinal
        one one {{{$n_offset} one {$n_ordinal}st}}
        one * {{{$n_offset} one {$n_ordinal}th}}
        * one {{{$n_offset} {$n_offset_} {$n_ordinal}st}}
        * * {{{$n_offset} {$n_offset_} {$n_ordinal}th}}"
      `);
    }),
  );

  it.effect("reads tags as text on request", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* written("a <b>{x}</b>"), "a {#b}{$x}{/b}");
      assert.strictEqual(yield* written("a <b>{x}</b>", { tags: false }), "a <b>{$x}</b>");
    }),
  );

  it.effect("says what it changes", () =>
    Effect.gen(function* () {
      const { message, warnings } = yield* convert("{0}, {d, date, short}");
      assert.strictEqual(serialize(message), "{$_0}, {$d :date length=short}");
      assert.deepStrictEqual(
        Array.map(warnings, ({ offset }) => offset),
        [0, 5],
      );
    }),
  );

  it.effect.each([
    ["{n", 2, "InvalidSyntax"],
    ["{n, plural, one {x}}", 0, "InvalidSyntax"],
    ["{n, plural, one {x} one {y} other {z}}", 20, "InvalidSyntax"],
    ["{n, plural, one {x other {z}}", 29, "InvalidSyntax"],
    ["a <b>c", 6, "InvalidSyntax"],
    ["a </b>", 2, "InvalidSyntax"],
    ["<b>x}</b>", 4, "InvalidSyntax"],
    ['<a href="x">c</a>', 0, "InvalidSyntax"],
    ["a\0", 1, "InvalidSyntax"],
    ["{n, spellout}", 0, "UnsupportedFeature"],
    ["x {n, number, ::compact-short}", 2, "UnsupportedFeature"],
    ["{n, number, ::currency/EUR .0#}", 0, "UnsupportedFeature"],
    ["{n, plural, offset:100 other {#}}", 0, "UnsupportedFeature"],
    ["{d, date, ::Gy}", 0, "UnsupportedFeature"],
    [String.repeat(10)("{a, select, x {x} other {y}}"), 0, "UnsupportedFeature"],
  ] as const)("rejects %s", ([source, offset, tag]) =>
    Effect.gen(function* () {
      const { reason } = yield* Effect.flip(convert(source));
      assert.deepStrictEqual([reason._tag, reason.offset], [tag, offset]);
    }),
  );

  it.effect("gives a valid message for whatever it accepts", () =>
    Effect.gen(function* () {
      const [first, ...rest] = Array.map(cases, ([source]) => source);
      expect(yield* failingSeeds([first ?? "", ...rest], isValid)).toEqual([]);
    }),
  );
});
