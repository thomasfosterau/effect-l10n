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
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import type * as Lowering from "@thomasfosterau/effect-l10n/compiler/Lowering";
import { type Options, target } from "./AppleTarget";
import { Catalog, simulate } from "./__fixtures__/simulator";

const decodeCatalog = Schema.decodeEffect(Catalog);

const platform = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);

const harness = (bidiIsolation: "default" | "none") => ({
  target,
  options: { bidiIsolation },
  bidiIsolation,
  params: (message: Lowering.Message, params: Testing.Params) =>
    Option.some(coerceAll(message, params)),
  load: ({ files, project, options }: Testing.Output<typeof Options>) =>
    Effect.map(decodeCatalog(files["Localizable.xcstrings"] ?? ""), (catalog) =>
      Effect.fnUntraced(function* (id: string, locale: string, params: Testing.Params) {
        const message = yield* Effect.fromOption(
          Array.findFirst(project.messages, (match) => match.id === id),
        );
        return yield* simulate(catalog, message, locale, params, options);
      }),
    ),
});

/** As Swift's typed accessors, which always pass every parameter, as its type. */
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

describe("the Apple target against the reference formatter", () => {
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

    scoped.effect("matches the reference on the conformance suite's messages", () =>
      Effect.gen(function* () {
        const cases = Array.filter(
          yield* Testing.conformance(yield* readSuites()),
          // Apple's plural rules read integers; fractional plural selection is documented.
          (current) =>
            !Array.some(
              Record.values(current.params),
              (value) => Predicate.isNumber(value) && !Number.isInteger(value),
            ),
        );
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
