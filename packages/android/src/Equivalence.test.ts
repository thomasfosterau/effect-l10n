import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { assert, describe, it } from "@effect/vitest";
import { coerceAll } from "@thomasfosterau/effect-l10n/compiler/internal/native";
import * as Testing from "@thomasfosterau/effect-l10n/compiler/Testing";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import type * as Lowering from "@thomasfosterau/effect-l10n/compiler/Lowering";
import { type Options, target } from "./AndroidTarget";
import { appOf, simulate } from "./__fixtures__/simulator";

const platform = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);

const harness = (bidiIsolation: "default" | "none") => ({
  target,
  options: { kotlin: { package: "com.example.l10n" }, bidiIsolation },
  bidiIsolation,
  params: (message: Lowering.Message, params: Testing.Params) =>
    Option.some(coerceAll(message, params)),
  load: ({ files, project, options }: Testing.Output<typeof Options>) => {
    const app = appOf(files, project.messages, options);
    return Effect.succeed((id: string, locale: string, params: Testing.Params) =>
      simulate(app, id, locale, params),
    );
  },
});

/** As Kotlin's typed accessors, which always pass every parameter, as its type. */
const typed = (bidiIsolation: "default" | "none") => ({
  ...harness(bidiIsolation),
  params: (message: Lowering.Message, params: Testing.Params) =>
    Option.liftPredicate(coerceAll(message, params), (coerced) =>
      Array.every(message.params, (param) => Record.has(coerced, param.name)),
    ),
});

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

const readSuites = Effect.fn("readSuites")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return yield* Effect.forEach(suites, (file) => fs.readFileString(path.join(conformance, file)), {
    concurrency: 4,
  });
});

/** English messages, each in languages that have no translation of it. */
const untranslated: ReadonlyArray<Testing.Case> = Array.flatMap(
  [
    [".input {$n :integer} .match $n one {{{$n} item}} * {{{$n} items}}", {}],
    [".input {$n :number select=ordinal} .match $n one {{{$n}st}} two {{{$n}nd}} * {{{$n}th}}", {}],
    [
      "{$who}: {$n :currency currency=EUR}, {$n :l10n:relativeTime unit=day}, {$names :l10n:list}",
      { who: "Ana", names: ["Ana", "سارة", "Ben"] },
    ],
  ] as const,
  ([en, params], index) => {
    const source = { id: `untranslated${index}`, locales: { en } };
    return Array.map(
      Array.cartesian(["fr", "lv", "ar", "ja", "pl", "en-AU"], [0, 1, 2, 3, 21]),
      ([locale, count]): Testing.Case => ({ source, locale, params: { ...params, n: count } }),
    );
  },
);

/** Has every language, so that the project serves them all. */
const served: Testing.Case = {
  source: {
    id: "served",
    locales: { en: "en", fr: "fr", lv: "lv", ar: "ar", ja: "ja", pl: "pl", "en-AU": "en-AU" },
  },
  locale: "en",
  params: {},
};

describe("the Android target against the reference formatter", () => {
  it.layer(Layer.mergeAll(platform, Testing.reference))((scoped) => {
    scoped.effect(
      "selects and fills resources as the reference formats, in every locale",
      () =>
        Effect.gen(function* () {
          const cases = Testing.samples();
          const expected = { compared: cases.length, skipped: 0, mismatches: [] };
          assert.deepStrictEqual(yield* Testing.compare(harness("default"), cases), expected);
          assert.deepStrictEqual(yield* Testing.compare(harness("none"), cases), expected);
        }),
      // Thousands of cases: around 4 seconds on a CI runner, near the default timeout.
      30_000,
    );

    scoped.effect("formats text from another language in its own", () =>
      Effect.gen(function* () {
        const report = yield* Testing.compare(harness("default"), [served, ...untranslated]);
        assert.deepStrictEqual(report, { compared: 91, skipped: 0, mismatches: [] });
      }),
    );

    scoped.effect("matches the reference on the conformance suite's messages", () =>
      Effect.gen(function* () {
        const cases = yield* Testing.conformance(yield* readSuites());
        assert.isAbove(cases.length, 200);
        // Each case is its own project, so its locale is its source locale.
        const reports = yield* Effect.forEach(
          Array.flatMap(cases, (current) => [
            [typed("default"), current] as const,
            [typed("none"), current] as const,
          ]),
          ([each, current]) => Testing.compare(each, [current]),
          { concurrency: 1 },
        );
        assert.deepStrictEqual(
          Array.flatMap(reports, (report) => report.mismatches),
          [],
        );
        assert.isAbove(Array.filter(reports, (report) => report.compared === 1).length, 200);
      }),
    );
  });
});
