import { assert, describe, it } from "@effect/vitest";
import { failingSeeds } from "@thomasfosterau/effect-l10n-testing";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { parse } from "../messageformat/Parser";
import * as Serializer from "../messageformat/Serializer";
import { check } from "../messageformat/Validation";
import * as Paraglide from "./Paraglide";

const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

const read = (value: Schema.Json) =>
  Effect.map(Paraglide.read(encode({ message: value })), ({ entries, failures }) => ({
    texts: Array.map(entries, ({ message }) => Serializer.serialize(message)),
    warnings: Array.flatMap(entries, ({ warnings }) => warnings),
    failures: Array.map(failures, ({ reason }) => reason),
  }));

const complex = (
  declarations: ReadonlyArray<string>,
  match: Record.ReadonlyRecord<string, string>,
  selectors?: ReadonlyArray<string>,
): Schema.Json => [
  { declarations, match, ...Record.getSomes({ selectors: Option.fromUndefinedOr(selectors) }) },
];

const count = "input count";
const plural = "local p = count: plural";

/** Whether every message that a source gives has no errors, and reads back as it was written. */
const isValid = (source: string) =>
  Effect.flatMap(
    Paraglide.read(
      encode({
        plain: source,
        cases: [{ declarations: [`local p = ${source}`], match: { [source]: source, "p=*": "x" } }],
      }),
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

describe("Paraglide.read", () => {
  it.effect.each<readonly [string, string]>([
    ["Hi {name}!", "Hi {$name}!"],
    ["\\{x\\} \\\\ \\a {b", "\\{x\\} \\\\ \\\\a \\{b"],
    [
      "{#b}{name}{/b}{#icon name=|a \\| b| @x @y=|z|/}{#a to=$url size=2}l{/a}",
      "{#b}{$name}{/b}{#icon name=|a \\| b| @x @y=z /}{#a to=$url size=2}l{/a}",
    ],
    ["{n: number style=percent}", "{$n :percent}"],
    ["{n: number style=currency currency=$code}", "{$n :currency currency=$code}"],
    ["{n: icu:pound offset=1} {n: icu:pound}", "{$n :offset subtract=1} {$n :number}"],
    [
      "{d: datetime dateStyle=long timeZone=Europe/Berlin}",
      "{$d :date length=long timeZone=|Europe/Berlin|}",
    ],
    ["{n: relativetime unit=days numeric=auto}", "{$n :l10n:relativeTime unit=day numeric=auto}"],
  ])("converts %s", ([source, expected]) =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* read(source), {
        texts: [expected],
        warnings: [],
        failures: [],
      });
    }),
  );

  it.effect.each([
    [
      "a plural",
      complex([count, plural], { "p=one": "{count} cat", "p=other": "{count} cats" }),
      ".input {$count :number}\n.match $count\none {{{$count} cat}}\n* {{{$count} cats}}",
    ],
    [
      "an exact number with a plural, whose order it corrects",
      complex([count, "local e = count", plural], {
        "p=one, e=*": "one",
        "p=*, e=0": "none",
        "p=*, e=*": "{count}",
      }),
      ".input {$count :number}\n.match $count\none {{one}}\n0 {{none}}\n* {{{$count}}}",
    ],
    [
      "an offset, less which its exact numbers are",
      complex([count, "local e = count", "local p = count: plural offset=1"], {
        "e=1, p=*": "you",
        "e=*, p=one": "you and one",
        "e=*, p=*": "more",
      }),
      ".local $p = {$count :offset subtract=1}\n.match $p\n0 {{you}}\none {{you and one}}\n* {{more}}",
    ],
    [
      "an ordinal",
      complex([count, "local p = count: plural type=ordinal"], { "p=one": "st", "p=*": "th" }),
      ".local $p = {$count :number select=ordinal}\n.match $p\none {{st}}\n* {{th}}",
    ],
    [
      "inputs, by text or by number",
      complex([], { "os=ios, n=1": "a", "os=*, n=2": "b", "os=*, n=*": "c" }),
      ".input {$os :string}\n.local $n_exact = {$n :number select=exact}\n.match $os $n_exact\nios 1 {{a}}\n* 2 {{b}}\n* * {{c}}",
    ],
    [
      "an exact number that depends on the plural",
      complex([count, plural], { "count=1, p=one": "a", "count=*, p=*": "b" }, ["count", "p"]),
      ".local $count_exact = {$count :number select=exact}\n.local $p = {$count :number}\n.match $count_exact $p\n1 one {{a}}\n* * {{b}}",
    ],
    [
      "`other` beside a catch-all",
      complex(["input g", count, plural], { "g=m, p=other": "a", "g=*, p=*": "b" }, ["g", "p"]),
      ".input {$g :string}\n.input {$count :number}\n.match $g $count\nm other {{a}}\n* * {{b}}",
    ],
    [
      "one case, shown whatever it matches",
      complex(["input n", "input c", "local f = n: number style=currency currency=$c"], {
        "f=*": "{f}!",
      }),
      "{$n :currency currency=$c}!",
    ],
    [
      "constants and other names for an input",
      complex(['local x = "a\\"b"', "local y = z", 'local n = "5": number'], {
        "k=1": "{x} {y} {n}",
        "k=*": "{x}",
      }),
      '.local $k_exact = {$k :number select=exact}\n.match $k_exact\n1 {{a"b {$z} {5 :number}}}\n* {{a"b}}',
    ],
  ] as const)("converts %s", ([, source, expected]) =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* read(source), {
        texts: [expected],
        warnings: [],
        failures: [],
      });
    }),
  );

  it.effect("shows the key where no case matches", () =>
    Effect.gen(function* () {
      const { texts, warnings } = yield* read(complex([], { "os=ios": "a", "os=mac": "b" }));
      assert.deepStrictEqual(texts, [
        ".input {$os :string}\n.match $os\nios {{a}}\nmac {{b}}\n* {{message}}",
      ]);
      assert.strictEqual(warnings.length, 1);
    }),
  );

  it.effect("reads nested keys and descriptions", () =>
    Effect.gen(function* () {
      const { entries } = yield* Paraglide.read(
        encode({ nav: { home: [{ match: { "x=*": "Home" }, description: "The start" }] } }),
      );
      assert.deepStrictEqual(
        Array.map(entries, ({ id, description }) => [id, description]),
        [["nav.home", "The start"]],
      );
    }),
  );

  it.effect.each([
    ["ab {n: shout}", 3, "UnsupportedFeature"],
    ["ab {n: number notation=compact}", 3, "UnsupportedFeature"],
    ["ab {n: number style}", 3, "InvalidSyntax"],
    ["ab {n: icu:pound offset=100}", 3, "UnsupportedFeature"],
    ["ab {a b}", 3, "UnsupportedFeature"],
    ["ab {#b x}", 3, "InvalidSyntax"],
    ["ab {#}", 3, "InvalidSyntax"],
    ["ab {#1}", 3, "UnsupportedFeature"],
    ["ab\0", 2, "InvalidSyntax"],
    [1, 0, "InvalidSyntax"],
    [[{ match: {} }], 0, "InvalidSyntax"],
    [complex(["loca x"], { "x=*": "" }), 0, "InvalidSyntax"],
    [complex(["local x = y: number ="], { "x=*": "" }), 0, "InvalidSyntax"],
    [complex([plural], { "p=*": "{p}" }), 0, "UnsupportedFeature"],
    [complex(["local a = b", "local b = a"], { "a=*": "{a}" }), 0, "InvalidSyntax"],
    [
      complex(["local a = n: number", "local b = a: number"], { "x=*": "{b}" }),
      0,
      "UnsupportedFeature",
    ],
    [complex(["local a = n: number"], { "x=*": "{a: number}" }), 0, "UnsupportedFeature"],
    [
      complex(["local a = n: number"], { "x=*": "{n: number style=currency currency=$a}" }),
      0,
      "UnsupportedFeature",
    ],
    [complex(["local a = n: number"], { "a=1": "x", "a=*": "y" }), 0, "UnsupportedFeature"],
    [complex(['local a = "x"'], { "a=x": "x", "a=*": "y" }), 0, "UnsupportedFeature"],
    [
      complex(["local p = n: plural offset=1 type=ordinal"], { "p=one": "x", "p=*": "y" }),
      0,
      "UnsupportedFeature",
    ],
  ] satisfies ReadonlyArray<readonly [Schema.Json, number, string]>)(
    "doesn't import %j",
    ([source, offset, tag]) =>
      Effect.gen(function* () {
        const { failures } = yield* read(source);
        assert.deepStrictEqual(
          Array.map(failures, (reason) => [reason._tag, "offset" in reason ? reason.offset : -1]),
          [[tag, offset]],
        );
      }),
  );

  it.effect("gives valid messages for whatever it accepts", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* failingSeeds(
          [
            "count: plural type=ordinal",
            "{#b @x y=|z| u=$v}{n: number style=percent}{/b} \\{ {#i/}",
            "p=one, n=0, os=ios",
            "count: number style=currency currency=$code",
          ],
          isValid,
        ),
        [],
      );
    }),
  );
});
