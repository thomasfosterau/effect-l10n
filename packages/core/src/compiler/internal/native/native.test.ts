// Integration tests: whole messages, lowered as a native target lowers them
// and evaluated as its accessors would, against the reference formatter.
import { assert, describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { Locale } from "../../../Locale";
import { Formatter, formatToString } from "../../../messageformat/Formatter";
import { DraftFunctions, FunctionRegistry } from "../../../messageformat/FunctionRegistry";
import { params as paramsOf } from "../../../messageformat/Params";
import { parse } from "../../../messageformat/Parser";
import * as Ir from "../../Ir";
import * as Lowering from "../../Lowering";
import { check, type Limits } from "./check";
import { dateSkeleton } from "./dates";
import { type Format, type Resource, ResourceBody } from "./dispatch";
import { categoryOf, coerceAll, evaluate, formatArgs, type Inputs, selectionOf } from "./evaluate";
import { namesOf } from "./naming";
import { dispatchesOf, type ResourceOptions, resourcesOf, typesOf } from "./resources";
import { shareResources } from "./shared";
import { resolveSelector, Value } from "./values";

const tag = Schema.decodeSync(Locale);

const reference = Formatter.layer.pipe(
  Layer.provide(FunctionRegistry.layer),
  Layer.provide(Layer.succeed(DraftFunctions, true)),
);

const locales = ["en", "fr", "ru", "pl", "ar", "cy", "ja"];

const numbers = [0, 1, 2, 3, 4, 5, 6, 8, 11, 12, 13, 20, 21, 22, 100, 101, 1_000_000, 0.5, 1.5];

const target: Lowering.TargetInfo = {
  name: "native",
  capabilities: {
    selectors: "any",
    hasExactKeys: true,
    functions: "all",
    markup: "keep",
    hasAccessors: true,
  },
};

/** A message lowered in each locale, its first the source. */
const lower = Effect.fn("lower")(function* (texts: Record.ReadonlyRecord<string, string>) {
  const models = yield* Effect.all(
    Record.map(texts, (text) => parse(text)),
    { concurrency: 1 },
  );
  const source = yield* Effect.fromOption(Array.head(Record.values(models)));

  const ir = new Ir.Message({
    id: "m",
    doNotTranslate: false,
    params: Array.map(paramsOf(source), (param) => new Ir.Param(param)),
    locales: Record.map(
      models,
      (message, locale) =>
        new Ir.LocaleMessage({
          locale: tag(locale),
          from: tag(locale),
          source: texts[locale] ?? "",
          message,
        }),
    ),
  });
  return { models, message: Lowering.lowerMessage(ir, target)[0] };
});

const options = (holds: ResourceOptions["holds"]): ResourceOptions => ({
  bidiIsolation: "default",
  text: (text) => text,
  value: (text) => text,
  markup: () => "",
  holds,
});

/** Resources that hold every cardinal selector, or only those a platform's own rules can read. */
const kinds: Record.ReadonlyRecord<string, ResourceOptions> = {
  "every cardinal": options(() => true),
  "integer cardinals": options((selector) => !selector.digits),
  "no selector": options(() => false),
};

const fill = (format: Format, args: ReadonlyArray<string>): string =>
  Array.join(
    Array.map(format, (segment) =>
      Predicate.isString(segment) ? segment : (args[segment.arg - 1] ?? ""),
    ),
    "",
  );

/** A resource's text for a message's parameters. */
const textOf = Effect.fn("textOf")(function* (
  message: Lowering.Message,
  resource: Resource,
  locale: string,
  params: Inputs,
) {
  const args = yield* formatArgs(resource, locale, params, "default");

  return ResourceBody.$match(resource.body, {
    Text: ({ format }) => fill(format, args),
    Plural: ({ selector, categories }) => {
      const value = resolveSelector(
        message.locales[locale]?.declarations ?? [],
        Record.keys(typesOf(message)),
        selector.name,
      );
      const category = categoryOf(selector, selectionOf(value, params), locale);
      return Option.match(
        Array.findFirst(categories, (current) => current.category === category),
        { onNone: () => `no ${category}`, onSome: (current) => fill(current.format, args) },
      );
    },
  });
});

const samples: ReadonlyArray<readonly [string, (n: number) => Inputs]> = [
  [
    ".input {$count :integer} .match $count 0 {{none}} one {{one: {$count}}} * {{{$count} items}}",
    (count) => ({ count }),
  ],
  [
    ".input {$g :string} .input {$count :integer} .match $g $count male one {{he: one}} male * {{he: {$count}}} female * {{she}} * one {{one}} * * {{other}}",
    (count) => ({ count, g: ["male", "female", "x"][count % 3] ?? "x" }),
  ],
  [
    ".input {$a :integer} .input {$b :integer} .match $a $b one one {{1/1 {$a} {$b}}} one * {{1/* {$b}}} * one {{*/1 {$a}}} few few {{few/few}} * * {{{$a} and {$b}}}",
    (count) => ({ a: count, b: (count * 7) % 13 }),
  ],
  [
    ".local $c = {$count :integer} {{{#b}{$c}{/b} at {$d :date length=long}, {$amount :currency currency=EUR}}}",
    (count) => ({
      count,
      d: DateTime.toDateUtc(DateTime.makeUnsafe("2006-01-02T12:00:00Z")),
      amount: 3.5,
    }),
  ],
  [
    ".input {$count :integer} .local $m = {$count :offset subtract=1} .match $m one {{{$m} more}} * {{{$m :number minimumFractionDigits=2} more}}",
    (count) => ({ count }),
  ],
  [
    ".input {$x :number select=exact} .match $x 1 {{one exactly}} 2 {{two exactly}} * {{{$x} {|literal|} {$missing} {$x :unknown}}}",
    (xValue) => ({ x: xValue }),
  ],
  [
    ".input {$n :number select=ordinal} .match $n 1 {{first}} one {{{$n}: one}} two {{{$n}: two}} few {{{$n}: few}} many {{{$n}: many}} * {{{$n}: other}}",
    (count) => ({ n: count }),
  ],
  [
    ".input {$n :number minimumFractionDigits=1} .match $n 1.0 {{exactly 1.0}} zero {{zero {$n}}} one {{one {$n}}} few {{few {$n}}} many {{many {$n}}} * {{other {$n}}}",
    (count) => ({ n: count }),
  ],
  [
    ".input {$n :number maximumSignificantDigits=2} .match $n one {{one {$n}}} few {{few {$n}}} many {{many}} * {{other {$n}}}",
    (count) => ({ n: count * 1.25 }),
  ],
  [
    "{$who :string u:dir=rtl} {$n :unit unit=meter} {$names :l10n:list} {$n :l10n:relativeTime unit=day}",
    (count) => ({ who: "Ana", n: count, names: ["Ana", "Ben"] }),
  ],
];

const limits: Limits = {
  roundingModes: ["halfExpand"],
  units: ["meter"],
  calendars: ["gregory"],
  decidesResources: false,
};

/** What the test platform lacks for a message. */
const features = (source: string, decidesResources = false) =>
  Effect.gen(function* () {
    const { message } = yield* lower({ en: source });

    const found = check(
      message,
      dispatchesOf(
        message,
        options(() => true),
      ),
      {
        ...limits,
        decidesResources,
      },
    );
    return Array.map(found, (unsupported) => unsupported.feature);
  });

/** The skeletons of a message's dates. */
const skeleton = (source: string) =>
  Effect.gen(function* () {
    const { message } = yield* lower({ en: source });

    const args = Array.flatMap(
      Record.values(
        dispatchesOf(
          message,
          options(() => true),
        ),
      ),
      (value) => Array.flatMap(resourcesOf(value), (resource) => resource.args),
    );
    return Array.flatMap(args, ({ value }) =>
      Value.$is("Call")(value) ? [dateSkeleton(value)] : [],
    );
  });

describe("native resources", () => {
  it.layer(reference)((scoped) => {
    scoped.effect.each(Record.toEntries(kinds))(
      "read as the reference formats, with %s in them",
      ([, resourceOptions]) =>
        Effect.gen(function* () {
          const mismatches = yield* Effect.forEach(
            samples,
            ([source, inputs]) =>
              Effect.gen(function* () {
                const { models, message } = yield* lower(
                  Record.fromEntries(Array.map(locales, (locale) => [locale, source] as const)),
                );
                const own = dispatchesOf(message, resourceOptions);
                const shared = Record.map(
                  shareResources(message, own),
                  (shareResource) => shareResource.dispatch,
                );
                return yield* Effect.forEach(
                  Array.cartesian(locales, numbers),
                  ([locale, count]) =>
                    Effect.gen(function* () {
                      const params = coerceAll(message, inputs(count));
                      const model = yield* Effect.fromOption(Record.get(models, locale));
                      const expected = (yield* formatToString(model, { locale, params })).value;
                      const texts = yield* Effect.forEach(
                        Array.getSomes([Record.get(own, locale), Record.get(shared, locale)]),
                        (dispatch) =>
                          Effect.flatMap(
                            Effect.fromOption(evaluate(message, locale, dispatch, params)),
                            (resource) => textOf(message, resource, locale, params),
                          ),
                        { concurrency: 1 },
                      );

                      return Array.every(texts, (text) => text === expected) && texts.length === 2
                        ? []
                        : [{ source, locale, params, expected, texts }];
                    }),
                  { concurrency: 1 },
                );
              }),
            { concurrency: 1 },
          );
          assert.deepStrictEqual(Array.flatten(Array.flatten(mismatches)), []);
        }),
      // About 1,500 messages formatted three times.
      30_000,
    );
  });

  it.effect("have every key and argument of every locale's when shared", () =>
    Effect.gen(function* () {
      const { message } = yield* lower({
        en: ".input {$g :string} .match $g f {{{$who} sent her {$what}}} * {{{$who} sent {$what}}}",
        fr: "{$what} de {$who}",
      });
      const shared = shareResources(
        message,
        dispatchesOf(message, { ...options(() => true), bidiIsolation: "none" }),
      );
      assert.deepStrictEqual(
        Record.map(shared, ({ resources }) =>
          Array.map(resources, ({ key, body }) => [
            key,
            ResourceBody.$is("Text")(body) ? body.format : [],
          ]),
        ),
        {
          en: [
            ["m#g=f", [{ arg: 1 }, " sent her ", { arg: 2 }]],
            ["m#g=*", [{ arg: 1 }, " sent ", { arg: 2 }]],
            ["m", [{ arg: 1 }, " sent ", { arg: 2 }]],
          ],
          fr: [
            ["m#g=f", [{ arg: 2 }, " de ", { arg: 1 }]],
            ["m#g=*", [{ arg: 2 }, " de ", { arg: 1 }]],
            ["m", [{ arg: 2 }, " de ", { arg: 1 }]],
          ],
        },
      );
    }),
  );

  it.effect("keep the literal key `*` apart from the catch-all", () =>
    Effect.gen(function* () {
      const { message } = yield* lower({
        en: ".input {$s :string} .match $s |*| {{star}} * {{other}}",
      });
      const resources = Array.flatMap(
        Record.values(
          dispatchesOf(
            message,
            options(() => false),
          ),
        ),
        resourcesOf,
      );
      assert.deepStrictEqual(
        Array.map(resources, (resource) => resource.key),
        ["m#s=|*|", "m#s=*"],
      );
    }),
  );
});

describe("check", () => {
  it.effect("reports what a platform's formatters lack", () =>
    Effect.gen(function* () {
      const cases: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
        ["{$n :number} {$n :unit unit=meter} {$d :date calendar=gregory}", []],
        ["{$n :unit unit=mile}", [":unit unit mile"]],
        ["{$d :date calendar=hebrew}", [":date calendar hebrew"]],
        ["{$n :number roundingMode=ceil}", [":number roundingMode ceil"]],
        ["{$n :number useGrouping=always}", [":number useGrouping always"]],
        [
          "{$n :number minimumFractionDigits=$d}",
          [":number option minimumFractionDigits set by a variable"],
        ],
        ["{$n :shop:sku}", [":shop:sku"]],
      ];
      yield* Effect.forEach(
        cases,
        ([source, expected]) =>
          Effect.map(features(source), (found) => assert.deepStrictEqual(found, expected)),
        { concurrency: 1 },
      );
    }),
  );

  it.effect("covers a resource's own selector only when the accessor's rules choose it", () =>
    Effect.gen(function* () {
      const source = ".input {$n :number roundingMode=ceil} .match $n one {{one}} * {{other}}";
      assert.deepStrictEqual(yield* features(source), []);
      assert.deepStrictEqual(yield* features(source, true), [
        "plural selection on $n with roundingMode ceil",
      ]);
    }),
  );
});

describe("dateSkeleton", () => {
  it.effect("has the fields a call shows", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* skeleton(
          "{$d :date} {$d :date length=long fields=weekday-month-day} {$d :date length=short} {$d :time} {$d :time precision=second hour12=true} {$d :time precision=hour hour12=false timeZoneStyle=short} {$d :datetime timeZoneStyle=long}",
        ),
        ["yMMMd", "MMMMdEEEE", "yMd", "jmm", "hmmss", "Hz", "yMMMdjmmzzzz"],
      );
    }),
  );
});

describe("namesOf", () => {
  it.effect("keeps two parameters apart that share an identifier", () =>
    Effect.gen(function* () {
      const { message } = yield* lower({ en: "{$a-b} {$a.b} {$c}" });
      assert.deepStrictEqual(
        namesOf(message, (name) => name.replaceAll(/[^a-z]/g, "")),
        { "a-b": "ab", "a.b": "ab2", c: "c" },
      );
    }),
  );

  it.effect("keeps a parameter apart from a name the accessor uses", () =>
    Effect.gen(function* () {
      const { message } = yield* lower({ en: "{$res} {$res2}" });
      assert.deepStrictEqual(
        namesOf(message, (name) => name, ["res"]),
        { res: "res2", res2: "res22" },
      );
    }),
  );
});
