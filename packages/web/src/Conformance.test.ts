import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { assert, describe, it } from "@effect/vitest";
import * as Testing from "@thomasfosterau/effect-l10n/compiler/Testing";
import { parse } from "@thomasfosterau/effect-l10n/messageformat/Parser";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as R from "effect/Record";
import { type Compiled, importFrom, load, writeTree } from "./__fixtures__/harness";
import { compare } from "./__fixtures__/reference";
import { type Options, targetFor } from "./WebTarget";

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

const bidiStrategies: ReadonlyArray<"default" | "none"> = ["default", "none"];

describe("the web target against the reference formatter", () => {
  it.layer(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer, Testing.reference))((scoped) => {
    scoped.effect(
      "formats the test kit's samples as the reference does",
      () =>
        Effect.gen(function* () {
          const cases = Testing.samples();
          const report = yield* Testing.compare(
            {
              target: targetFor({}),
              options: {},
              load: Effect.fnUntraced(function* ({ files }: Testing.Output<typeof Options>) {
                const path = yield* Path.Path;
                const messages = yield* importFrom<R.ReadonlyRecord<string, Compiled>>(
                  path.join(yield* writeTree(files), "messages.js"),
                );
                return (id: string, locale: string, params: Testing.Params) =>
                  Effect.map(Effect.fromOption(R.get(messages, id)), (format) =>
                    format(params, { locale }),
                  );
              }),
            },
            cases,
          );
          assert.deepStrictEqual(report, {
            compared: cases.length,
            skipped: 0,
            mismatches: [],
          });
        }),
      // Thousands of cases.
      30_000,
    );

    scoped.effect("formats the conformance suite's messages as the reference does", () =>
      Effect.gen(function* () {
        const cases = yield* Testing.conformance(yield* readSuites());
        assert.isAbove(cases.length, 250);
        const { messages } = yield* load(Arr.map(cases, (c) => c.source));
        const mismatches = yield* Effect.forEach(
          cases,
          (c) =>
            Effect.gen(function* () {
              const message = yield* parse(c.source.locales[c.locale] ?? "");
              const compiled = yield* Effect.fromOption(R.get(messages, c.source.id));
              const found = yield* Effect.forEach(
                bidiStrategies,
                (bidi) => compare(message, compiled, c.locale, c.params, bidi),
                { concurrency: 1 },
              );
              return Arr.map(Arr.getSomes(found), (m) => ({ ...c, ...m }));
            }),
          { concurrency: 1 },
        );
        assert.deepStrictEqual(Arr.flatten(mismatches), []);
      }),
    );
  });
});
