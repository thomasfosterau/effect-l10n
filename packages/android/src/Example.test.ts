// Generates `examples/android`: its resources and accessors, and the
// expectations its Robolectric tests check them against, formatted by the
// reference formatter. `vp test run -u` rewrites them.
import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { assert, describe, it } from "@effect/vitest";
import * as Lowering from "@thomasfosterau/effect-l10n/compiler/Lowering";
import * as Testing from "@thomasfosterau/effect-l10n/compiler/Testing";
import {
  coerceAll,
  type Input,
  namesOf,
  type ParamType,
  paramType,
} from "@thomasfosterau/effect-l10n/compiler/internal/native";
import { formatToString } from "@thomasfosterau/effect-l10n/messageformat/Formatter";
import { parse } from "@thomasfosterau/effect-l10n/messageformat/Parser";
import { expectGoldenTree } from "@thomasfosterau/effect-l10n-testing";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { Options, target } from "./AndroidTarget";
import { cases, checks, escapes, type Sample } from "./__fixtures__/example";
import { project } from "./__fixtures__/harness";
import { appOf, simulate } from "./__fixtures__/simulator";
import { kotlinIdentifier, kotlinString } from "./internal/kotlin";

const example = new URL("../../../examples/android/", import.meta.url).pathname;

const Messages = Schema.fromJsonString(
  Schema.Struct({
    sourceLocale: Schema.String,
    messages: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        description: Schema.optionalKey(Schema.String),
        locales: Schema.Record(Schema.String, Schema.String),
      }),
    ),
  }),
);

const kotlinLiteral = (value: Input, type: ParamType): string => {
  if (value instanceof Date) return `Instant.ofEpochMilli(${value.getTime()}L)`;
  if (Predicate.isNumber(value)) {
    const digits = Object.is(value, -0) ? "-0" : String(value);
    return type === "number" && Number.isInteger(value) ? `${digits}.0` : digits;
  }
  return Array.isArray(value)
    ? `listOf(${Array.join(
        Array.map(value, (each) => kotlinString(String(each))),
        ", ",
      )})`
    : kotlinString(String(value));
};

/** Text without the narrow space before "PM", which only some Node versions write. */
const plainSpaces = (text: string): string => text.replaceAll(/\u202F(?=[AP]M|[صم])/gu, " ");

const platform = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);

/** A Kotlin file of what each accessor gives for each case, in each locale. */
const expectationsOf = Effect.fn("expectationsOf")(function* (
  object: string,
  samples: ReadonlyArray<Sample>,
  options: typeof Options.Encoded,
  variants: Record.ReadonlyRecord<string, string> = {},
) {
  const lowered = yield* project(samples, { variants });
  const decoded = yield* Schema.decodeEffect(Options)(options);
  const files = yield* target.emit(lowered, decoded);
  assert.deepStrictEqual(
    Array.flatMap(lowered.messages, (message) => target.check?.(message, decoded) ?? []),
    [],
  );
  const app = appOf(files, lowered.messages, decoded);
  const functions = yield* Effect.forEach(
    Array.zip(samples, lowered.messages),
    ([sample, message], index) => {
      const names = namesOf(message, kotlinIdentifier, ["res"]);
      return Effect.map(
        Effect.forEach(
          Array.cartesian(Record.keys(message.locales), sample.cases),
          ([locale, params]) =>
            Effect.gen(function* () {
              const coerced = coerceAll(message, params);
              const own = yield* Effect.fromOption(Record.get(message.locales, locale));
              const source = yield* parse(sample.locales[own.from] ?? "");
              const expected = (yield* formatToString(source, {
                locale: Lowering.formatLocale(own),
                params: coerced,
              })).value;
              const simulated = yield* simulate(app, message.id, locale, coerced);

              assert.strictEqual(simulated, expected, `${sample.id} in ${locale}`);
              const segments = sample.id.split(".");
              const name = Array.join(
                [
                  ...Array.map(Array.dropRight(segments, 1), (text) =>
                    kotlinIdentifier(text, true),
                  ),
                  kotlinIdentifier(segments.at(-1) ?? sample.id),
                ],
                ".",
              );
              const args = Array.map(message.params, (param) =>
                Option.match(Record.get(coerced, param.name), {
                  onNone: () => "",
                  onSome: (value) =>
                    `${names[param.name] ?? ""} = ${kotlinLiteral(value, paramType(param))}`,
                }),
              );
              return `        Expectation(${kotlinString(locale)}, ${kotlinString(sample.id)}, ${kotlinString(plainSpaces(expected))}) { ${object}.${name}(${Array.join(["it", ...args], ", ")}) },\n`;
            }),
          { concurrency: 1 },
        ),
        // A function each, for the JVM's limit on a method's size.
        (lines) => ({
          name: `message${index}`,
          code: `    private fun message${index}(): List<Expectation> = listOf(\n${Array.join(lines, "")}    )\n`,
        }),
      );
    },
    { concurrency: 1 },
  );
  const kotlin = `// Generated by the Android target's tests from the reference formatter. Do not edit.
package com.example.basket

import com.example.basket.l10n.${object}
import java.time.Instant

internal object ${object}Expectations {
    val all: List<Expectation> = listOf(
${Array.join(
  Array.map(functions, ({ name }) => `        ${name}(),\n`),
  "",
)}    ).flatten()

${Array.join(
  Array.map(functions, ({ code }) => code),
  "\n",
)}}
`;
  return { files, expectations: { [`${object}Expectations.kt`]: kotlin } };
});

const kotlin = { package: "com.example.basket.l10n", namespace: "com.example.basket" };

describe("the Android example", () => {
  it.layer(Layer.mergeAll(platform, Testing.reference))((scoped) => {
    scoped.effect(
      "is generated, and its expectations are what its resources give",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const { messages } = yield* Schema.decodeEffect(Messages)(
            yield* fs.readFileString(path.join(example, "messages.json")),
          );
          const samples = Array.map(messages, (message): Sample => ({
            ...message,
            cases: cases[message.id] ?? [],
          }));
          assert.isTrue(
            Array.every(samples, (sample) => Array.isReadonlyArrayNonEmpty(sample.cases)),
          );
          const app = yield* expectationsOf(
            "L10n",
            samples,
            { kotlin: { ...kotlin, compose: true } },
            { "en-AU": "en" },
          );
          const checked = yield* expectationsOf("ChecksL10n", checks, {
            kotlin: { ...kotlin, name: "ChecksL10n", access: "internal" },
            file: "strings",
            bidiIsolation: "default",
          });
          const escaped = yield* expectationsOf("EscapesL10n", escapes, {
            kotlin: { ...kotlin, name: "EscapesL10n", access: "internal" },
          });
          const folder = path.join(example, "app", "src");
          yield* expectGoldenTree(app.files, path.join(folder, "main", "l10n"));
          yield* Effect.forEach(
            Record.toEntries({ checks: checked, escapes: escaped }),
            ([name, { files }]) =>
              expectGoldenTree(
                // The app has its own list of locales.
                Record.filter(files, (_, file) => !file.startsWith("res/xml/")),
                path.join(folder, "debug", name),
              ),
            { concurrency: 1, discard: true },
          );
          yield* expectGoldenTree(
            { ...app.expectations, ...checked.expectations, ...escaped.expectations },
            path.join(folder, "test", "generated"),
          );
        }),
      // About 4,000 cases, each formatted twice: too near the default timeout on a CI runner.
      30_000,
    );
  });
});
