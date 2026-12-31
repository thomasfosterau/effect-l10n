import { assert, describe, it } from "@effect/vitest";
import { failingSeeds } from "@thomasfosterau/effect-l10n-testing";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { parse } from "../messageformat/Parser";
import * as Serializer from "../messageformat/Serializer";
import { check } from "../messageformat/Validation";
import * as I18next from "./I18next";

const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

const read = (json: Schema.JsonObject, options: Partial<I18next.Options> = {}) =>
  Effect.map(I18next.read(encode(json), { locale: "en", ...options }), (imported) => ({
    ...imported,
    texts: Record.fromEntries(
      Array.map(imported.entries, ({ key, message }) => [key, Serializer.serialize(message)]),
    ),
    warnings: Array.flatMap(imported.entries, ({ warnings }) => warnings),
    failures: Array.map(imported.failures, ({ key, reason }) => [key, reason._tag]),
  }));

/** Whether every message that a source gives has no errors, and reads back as it was written. */
const isValid = (source: string) =>
  Effect.flatMap(
    I18next.read(
      encode({ x: "inner {{y}}", message: source, message_one: source, message_other: "o" }),
      { locale: "pl", contexts: ["one"] },
    ),
    ({ entries }) =>
      Effect.map(
        Effect.forEach(
          entries,
          ({ message }) => {
            const text = Serializer.serialize(message);
            return Effect.map(
              Effect.orDie(parse(text)),
              (again) =>
                Array.isReadonlyArrayEmpty(check(again)) && Serializer.serialize(again) === text,
            );
          },
          { concurrency: 1 },
        ),
        (results) => Array.every(results, (valid) => valid),
      ),
  );

describe("I18next.read", () => {
  it.effect("flattens keys, and gives each an ID", () =>
    Effect.gen(function* () {
      const { entries } = yield* read({
        nav: { "sign-in": "Sign in" },
        steps: ["One", { title: "Two" }],
        missing: null,
      });
      assert.deepStrictEqual(
        Array.map(entries, ({ key, id }) => [key, id]),
        [
          ["nav.sign-in", "nav.sign_in"],
          ["steps.0", "steps.m_0"],
          ["steps.1.title", "steps.m_1.title"],
        ],
      );
    }),
  );

  it.effect("makes a message of a key's plural forms", () =>
    Effect.gen(function* () {
      const { texts, warnings } = yield* read({
        item_zero: "No items",
        item_one: "{{count}} item",
        item_other: "{{count}} items",
        place_ordinal_one: "{{count}}st",
        place_ordinal_other: "{{count}}th",
        step_one: "Step one",
      });
      assert.deepStrictEqual(texts, {
        item: ".input {$count :number}\n.match $count\n0 {{No items}}\none {{{$count} item}}\n* {{{$count} items}}",
        place_ordinal:
          ".input {$count :number select=ordinal}\n.match $count\none {{{$count}st}}\n* {{{$count}th}}",
        step_one: "Step one",
      });
      assert.deepStrictEqual(warnings, []);
    }),
  );

  it.effect("says which text i18next would never show", () =>
    Effect.gen(function* () {
      const forms = { item: "Items", item_one: "1", item_few: "few", item_other: "many" };
      const english = yield* read(forms);
      assert.strictEqual(english.warnings.length, 2);
      // Polish has a fourth category, for which i18next shows the key without one.
      const polish = yield* read(forms, { locale: "pl" });
      assert.deepStrictEqual(polish.warnings, []);
      assert.strictEqual(
        polish.texts["item"],
        ".input {$count :number}\n.match $count\none {{1}}\nfew {{few}}\nmany {{Items}}\n* {{many}}",
      );
    }),
  );

  it.effect("selects on the contexts it is told of, then on the count", () =>
    Effect.gen(function* () {
      const forms = {
        invite_one: "one",
        invite_other: "others",
        invite_male_other: "men",
      };
      const { texts } = yield* read(forms, { contexts: ["male"] });
      // i18next finds `invite_one` for one man, before `invite_male_other`.
      assert.deepStrictEqual(texts, {
        invite:
          ".input {$context :string}\n.input {$count :number}\n.match $context $count\nmale one {{one}}\nmale * {{men}}\n* one {{one}}\n* * {{others}}",
      });
      assert.deepStrictEqual(Record.keys((yield* read(forms)).texts), ["invite", "invite_male"]);
    }),
  );

  it.effect("shows the key in a context without a text", () =>
    Effect.gen(function* () {
      const { texts, warnings } = yield* read({ friend_male: "He" }, { contexts: ["male"] });
      assert.strictEqual(
        texts["friend"],
        ".input {$context :string}\n.match $context\nmale {{He}}\n* {{friend}}",
      );
      assert.strictEqual(warnings.length, 1);
    }),
  );

  it.effect.each<readonly [string, string]>([
    ["{{- name}} {{ user.name }}", "{$name} {$user.name}"],
    ["{{0}} { }", "{$_0} \\{ \\}"],
    [
      "{{n, number}} {{n, number(minimumFractionDigits: 2)}}",
      "{$n :number} {$n :number minimumFractionDigits=2}",
    ],
    ["{{n, currency(EUR)}}", "{$n :currency currency=EUR}"],
    [
      "{{n, currency(currency: EUR; minimumFractionDigits: 0; maximumFractionDigits: 0)}}",
      "{$n :currency currency=EUR fractionDigits=0}",
    ],
    ["{{n, number(style: percent; useGrouping: false)}}", "{$n :percent useGrouping=never}"],
    [
      "{{n, relativetime}} {{n, relativetime(quarters)}}",
      "{$n :l10n:relativeTime unit=day} {$n :l10n:relativeTime unit=quarter}",
    ],
    ["{{x, list(type: disjunction)}}", "{$x :l10n:list type=disjunction}"],
    [
      "{{d, datetime}} {{d, datetime(dateStyle: long)}}",
      "{$d :date length=short} {$d :date length=long}",
    ],
    ["{{d, datetime(timeStyle: short)}}", "{$d :time}"],
    [
      "{{d, datetime(dateStyle: medium; timeStyle: medium)}}",
      "{$d :datetime timePrecision=second}",
    ],
    [
      "{{d, datetime(year: numeric; month: long; day: numeric; timeZone: Europe/Berlin)}}",
      "{$d :date fields=year-month-day length=long timeZone=|Europe/Berlin|}",
    ],
    [
      "{{d, datetime(weekday: short; month: short; day: numeric)}}",
      "{$d :date fields=month-day-weekday}",
    ],
  ])("converts %s", ([source, expected]) =>
    Effect.gen(function* () {
      const { texts, failures } = yield* read({ message: source });
      assert.deepStrictEqual(failures, []);
      assert.strictEqual(texts["message"], expected);
    }),
  );

  it.effect("puts a nested message in the text that names it", () =>
    Effect.gen(function* () {
      const { texts, failures } = yield* read({
        app: "the {{kind}} app",
        welcome: "Welcome to $t(app)",
        loop: "$t(pool)",
        pool: "$t(loop)",
        items_one: "one",
        items_other: "many",
        counted: "$t(items)",
        options: '$t(app, {"kind": "x"})',
        elsewhere: "$t(common:app)",
      });
      assert.strictEqual(texts["welcome"], "Welcome to the {$kind} app");
      assert.deepStrictEqual(failures, [
        ["loop", "UnsupportedFeature"],
        ["pool", "UnsupportedFeature"],
        ["counted", "UnsupportedFeature"],
        ["options", "UnsupportedFeature"],
        ["elsewhere", "UnsupportedFeature"],
      ]);
    }),
  );

  it.effect.each([
    ["{{n, uppercase}}", "UnsupportedFeature"],
    ["{{n, number(notation: compact)}}", "UnsupportedFeature"],
    ["{{n, number(style: unit)}}", "UnsupportedFeature"],
    ["{{d, datetime(dateStyle: full; timeStyle: full)}}", "UnsupportedFeature"],
    ["{{d, datetime(era: long)}}", "UnsupportedFeature"],
    ["{{n, relativetime(range: day; x: y)}}", "UnsupportedFeature"],
    ["{{x, list(x: y)}}", "UnsupportedFeature"],
    ["{{a b}}", "UnsupportedFeature"],
    ["a\0", "InvalidSyntax"],
    [1, "InvalidSyntax"],
  ] as const)("doesn't import %j", ([value, tag]) =>
    Effect.gen(function* () {
      assert.deepStrictEqual((yield* read({ message: value })).failures, [["message", tag]]);
    }),
  );

  it.effect("keeps the first of two keys with the same ID", () =>
    Effect.gen(function* () {
      const { texts, failures } = yield* read({ "a-b": "1", a_b: "2" });
      assert.deepStrictEqual(texts, { "a-b": "1" });
      assert.deepStrictEqual(failures, [["a_b", "DuplicateId"]]);
    }),
  );

  it.effect("fails on a file that isn't an object, or a locale that isn't one", () =>
    Effect.gen(function* () {
      const list = yield* Effect.flip(I18next.read("[]", { locale: "en" }));
      const locale = yield* Effect.flip(I18next.read("{}", { locale: "not a locale" }));
      assert.deepStrictEqual([list._tag, locale._tag], ["InvalidFile", "InvalidFile"]);
    }),
  );

  it.effect("gives valid messages for whatever it accepts", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* failingSeeds(
          [
            "Hi {{- name}} {{n, number(style: percent)}} $t(x)",
            "{{d, datetime(dateStyle: long; timeZone: UTC)}} {{n, currency(EUR)}}",
          ],
          isValid,
        ),
        [],
      );
    }),
  );
});
