import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { assert, describe, it } from "@effect/vitest";
import { coerceAll, type Inputs } from "@thomasfosterau/effect-l10n/compiler/internal/native";
import { formatToString } from "@thomasfosterau/effect-l10n/messageformat/Formatter";
import { parseResult } from "@thomasfosterau/effect-l10n/messageformat/Parser";
import { check as validate } from "@thomasfosterau/effect-l10n/messageformat/Validation";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { Options, target } from "./AppleTarget";
import { project, type Source } from "./__fixtures__/harness";
import { reference } from "./__fixtures__/reference";
import { Catalog, simulate } from "./__fixtures__/simulator";

const locales = ["en", "fr", "ru", "pl", "ar", "cy", "ja"];

const numbers = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15, 20, 21, 22, 23, 25, 100, 101, 102, 1000000,
];

const day = DateTime.toDateUtc(DateTime.makeUnsafe("2006-01-02T12:00:00Z"));

/** Plural-heavy messages, and the parameters for a number. */
export const samples: ReadonlyArray<readonly [string, (n: number) => Inputs]> = [
  [
    ".input {$count :integer} .match $count 0 {{none}} one {{one: {$count}}} * {{{$count} items}}",
    (count) => ({ count }),
  ],
  [
    ".input {$count :integer} .match $count 1 {{exactly one}} one {{one-ish {$count}}} few {{a few}} * {{other}}",
    (count) => ({ count: count + 0.5 }),
  ],
  [
    ".input {$g :string} .input {$count :integer} .match $g $count male one {{he: one}} male * {{he: {$count}}} female * {{she}} * one {{one}} * * {{other}}",
    (count) => ({ count, g: ["male", "female", "x"][count % 3] ?? "x" }),
  ],
  [
    ".input {$a :integer} .input {$b :integer} .match $a $b one one {{1/1 {$a} {$b}}} one * {{1/* {$b}}} * one {{*/1 {$a}}} few few {{few/few}} * * {{{$a} and {$b}}}",
    (n) => ({ a: n, b: (n * 7) % 13 }),
  ],
  [
    ".local $c = {$count :integer} .match $c * {{{#b}{$c}{/b} at {$d :date length=long}, {$amount :currency currency=EUR}}}",
    (count) => ({ count, d: day, amount: 3.5 }),
  ],
  [
    "Hello, {$name}! {#i}You have{/i} {$count :integer} {$count :percent} 100%",
    (count) => ({ count, name: "Ana" }),
  ],
  [
    ".input {$count :integer} .local $m = {$count :offset subtract=1} .match $m one {{{$m} more}} * {{{$m :number minimumFractionDigits=2} more}}",
    (count) => ({ count }),
  ],
  [
    ".input {$x :number select=exact} .match $x 1 {{one exactly}} 2 {{two exactly}} * {{{$x} {|literal|} {$missing}}}",
    (x) => ({ x }),
  ],
  [
    ".input {$n :number select=ordinal} .match $n 1 {{first}} zero {{{$n}: zero}} one {{{$n}: one}} two {{{$n}: two}} few {{{$n}: few}} many {{{$n}: many}} * {{{$n}: other}}",
    (n) => ({ n }),
  ],
  // Halves: 1 shows as 1.0, 1.5 as 1.5.
  [
    ".input {$n :number minimumFractionDigits=1} .match $n 1.0 {{exactly 1.0}} zero {{zero {$n}}} one {{one {$n}}} two {{two}} few {{few {$n}}} many {{many {$n}}} * {{other {$n}}}",
    (n) => ({ n: n / 2 }),
  ],
  [
    ".input {$n :number maximumSignificantDigits=2} .match $n one {{one {$n}}} few {{few {$n}}} many {{many}} * {{other {$n}}}",
    (n) => ({ n: n * 1.25 }),
  ],
  [
    ".input {$c :integer} .input {$x :number minimumFractionDigits=1} .match $c $x one one {{{$c}/{$x}: one one}} one * {{one *}} * one {{* one {$x}}} * few {{* few}} * * {{{$c}/{$x}}}",
    (n) => ({ c: n, x: n % 3 === 0 ? n + 0.5 : n }),
  ],
  [
    ".input {$g :string} .input {$n :integer select=ordinal} .match $g $n f one {{she: one}} f * {{she: {$n}}} * two {{two}} * * {{{$n}}}",
    (n) => ({ g: n % 2 === 0 ? "f" : "x", n }),
  ],
  // Percentages select by the digits they show: 1.49% as 1, 1.5% as 2.
  [
    ".input {$p :percent} .match $p 0 {{none}} zero {{zero {$p}}} one {{one {$p}}} two {{two {$p}}} few {{few {$p}}} many {{many {$p}}} * {{{$p} of it}}",
    (n) => ({ p: n / 100 }),
  ],
  [
    ".input {$p :percent} .match $p one {{one {$p}}} * {{{$p} of it}}",
    (n) => ({ p: (n + 0.49) / 100 }),
  ],
  [
    ".input {$p :percent maximumFractionDigits=1} .match $p 1.5 {{exactly 1.5}} one {{one {$p}}} few {{few {$p}}} * {{{$p} of it}}",
    (n) => ({ p: (n + 0.5) / 100 }),
  ],
  [
    ".input {$c :integer} .input {$p :percent} .match $p $c one one {{one of one}} one * {{one of {$c}}} * one {{{$p} of one}} * * {{{$p} of {$c}}}",
    (n) => ({ c: n, p: (n % 3) / 100 }),
  ],
];

const platform = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);

const decodeOptions = Schema.decodeEffect(Options);
const decodeCatalog = Schema.decodeEffect(Catalog);

/** The emitted catalog and lowered messages for sources. */
const compiled = Effect.fn("compiled")(function* (
  sources: ReadonlyArray<Source>,
  options: typeof Options.Encoded,
) {
  const lowered = yield* project(sources);
  const decoded = yield* decodeOptions(options);
  const files = yield* target.emit(lowered, decoded);
  const catalog = yield* decodeCatalog(files["Localizable.xcstrings"] ?? "");
  return { lowered, decoded, catalog };
});

const mismatches = Effect.fn("mismatches")(function* (
  sources: ReadonlyArray<Source>,
  cases: ReadonlyArray<{
    readonly index: number;
    readonly locale: string;
    readonly params: Inputs;
  }>,
  bidiIsolation: "default" | "none",
) {
  const { lowered, decoded, catalog } = yield* compiled(sources, { bidiIsolation });
  const found = yield* Effect.forEach(
    cases,
    ({ index, locale, params }) =>
      Effect.gen(function* () {
        const message = yield* Effect.fromOption(Arr.get(lowered.messages, index));
        const coerced = coerceAll(message, params);
        const expected = (yield* formatToString(yield* parsed(sources, index, locale), {
          locale,
          bidiIsolation,
          params: coerced,
        })).value;
        const actual = yield* simulate(catalog, message, locale, coerced, decoded);
        return expected === actual
          ? Option.none()
          : Option.some({
              source: sources[index]?.locales[locale],
              locale,
              params: coerced,
              expected,
              actual,
            });
      }),
    { concurrency: 1 },
  );
  return Arr.getSomes(found);
});

const parsed = (sources: ReadonlyArray<Source>, index: number, locale: string) =>
  Effect.fromOption(Option.flatMap(Arr.get(sources, index), (s) => R.get(s.locales, locale))).pipe(
    Effect.flatMap((text) =>
      Result.match(parseResult(text), {
        onFailure: () => Effect.die(`unparsed ${text}`),
        onSuccess: Effect.succeed,
      }),
    ),
  );

describe("the Apple target against the reference formatter", () => {
  it.layer(Layer.mergeAll(platform, reference))((scoped) => {
    scoped.effect(
      "selects and fills resources as the reference formats, in every locale",
      () =>
        Effect.gen(function* () {
          const sources = Arr.map(samples, ([source], i): Source => ({
            id: `m${i}`,
            locales: R.fromEntries(Arr.map(locales, (l) => [l, source] as const)),
          }));
          const cases = Arr.flatMap(samples, ([, params], index) =>
            Arr.flatMap(locales, (locale) =>
              Arr.map(numbers, (n) => ({ index, locale, params: params(n) })),
            ),
          );
          assert.deepStrictEqual(yield* mismatches(sources, cases, "default"), []);
          assert.deepStrictEqual(yield* mismatches(sources, cases, "none"), []);
        }),
      // About 2,000 cases: around 4 seconds on a CI runner, near the default timeout.
      30_000,
    );

    scoped.effect("matches the reference on the conformance suite's messages", () =>
      Effect.gen(function* () {
        const cases = yield* readCases();
        assert.isAbove(cases.length, 200);
        const sources = Arr.map(cases, (c, i): Source => ({
          id: `m${i}`,
          locales: { [c.locale]: c.src },
        }));
        const runs = Arr.map(cases, (c, index) => ({ index, locale: c.locale, params: c.params }));
        // Each case is its own project, so its locale is its source locale.
        const results = yield* Effect.forEach(
          Arr.zip(sources, runs),
          ([source, run]) =>
            Effect.gen(function* () {
              const { lowered, decoded } = yield* compiled([source], {});
              const message = yield* Effect.fromOption(Arr.head(lowered.messages));
              if (Arr.isReadonlyArrayNonEmpty(target.check?.(message, decoded) ?? [])) return [];
              // Swift's typed accessors always pass every parameter, as its type.
              const coerced = coerceAll(message, run.params);
              if (!Arr.every(message.params, (p) => R.has(coerced, p.name))) return [];
              return Arr.flatten(
                yield* Effect.forEach(
                  ["default", "none"] as const,
                  (bidi) => mismatches([source], [{ ...run, index: 0 }], bidi),
                  { concurrency: 1 },
                ),
              );
            }),
          { concurrency: 1 },
        );
        assert.deepStrictEqual(Arr.flatten(results), []);
      }),
    );
  });
});

const Properties = {
  locale: Schema.optionalKey(Schema.String),
  params: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        name: Schema.String,
        value: Schema.Union([Schema.String, Schema.Finite, Schema.Boolean]),
      }),
    ),
  ),
};

const Suite = Schema.fromJsonString(
  Schema.Struct({
    defaultTestProperties: Schema.optionalKey(Schema.Struct(Properties)),
    tests: Schema.Array(Schema.Struct({ src: Schema.String, ...Properties })),
  }),
);

const suites = [
  "syntax.json",
  "bidi.json",
  "fallback.json",
  "pattern-selection.json",
  "u-options.json",
  "functions/currency.json",
  "functions/date.json",
  "functions/datetime.json",
  "functions/integer.json",
  "functions/number.json",
  "functions/offset.json",
  "functions/percent.json",
  "functions/string.json",
  "functions/time.json",
];

const conformance = new URL("../../core/src/messageformat/__conformance__/", import.meta.url)
  .pathname;

/** The suite's valid cases with only default functions and integral plural selection. */
const readCases = Effect.fn("readCases")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const all = yield* Effect.forEach(
    suites,
    (file) =>
      fs.readFileString(path.join(conformance, file)).pipe(
        Effect.flatMap(Schema.decodeEffect(Suite)),
        Effect.map((suite) =>
          Arr.map(suite.tests, (test) => {
            const merged = { ...suite.defaultTestProperties, ...test };
            return {
              src: test.src,
              locale: merged.locale ?? "en-US",
              params: R.fromEntries(
                Arr.map(merged.params ?? [], ({ name, value }) => [name, value] as const),
              ),
            };
          }),
        ),
      ),
    { concurrency: 4 },
  );
  return Arr.filter(Arr.flatten(all), (c) =>
    Result.match(parseResult(c.src), {
      onFailure: () => false,
      onSuccess: (message) =>
        !c.src.includes(":test:") &&
        !Arr.some(validate(message), (d) => d.severity === "error") &&
        // Apple's plural rules read integers; fractional plural selection is documented.
        !Arr.some(R.values(c.params), (v) => P.isNumber(v) && !Number.isInteger(v)),
    }),
  );
});
