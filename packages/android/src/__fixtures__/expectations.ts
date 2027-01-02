// What an example's accessors are checked against: a Kotlin file of what each
// gives for each case in each locale, formatted by the reference formatter.
import * as Lowering from "@thomasfosterau/effect-l10n/compiler/Lowering";
import {
  coerceAll,
  type Input,
  type Inputs,
  namesOf,
  type ParamType,
  paramType,
} from "@thomasfosterau/effect-l10n/compiler/internal/native";
import { formatToString } from "@thomasfosterau/effect-l10n/messageformat/Formatter";
import { parse } from "@thomasfosterau/effect-l10n/messageformat/Parser";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { pathOf } from "../internal/accessors";
import { kotlinIdentifier, kotlinString } from "../internal/kotlin";
import { cases, type Sample } from "./example";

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

/** The messages both examples' apps show, which are in the Android one's folder. */
export const appSamples = Effect.fn("appSamples")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const file = new URL("../../../../examples/android/messages.json", import.meta.url).pathname;
  const { messages } = yield* Schema.decodeEffect(Messages)(yield* fs.readFileString(file));

  return Array.map(messages, (message): Sample => ({
    ...message,
    cases: cases[message.id] ?? [],
  }));
});

/** What differs between the platforms' expectations. */
export interface Settings {
  /** The accessors' object, in `com.example.basket.l10n`. */
  readonly object: string;
  /** The class an instant is. */
  readonly instant: { readonly name: string; readonly make: string };
  /** Names the accessors keep from parameters. */
  readonly taken: ReadonlyArray<string>;
}

const kotlinLiteral = (value: Input, type: ParamType, instant: string): string => {
  if (value instanceof Date) return `${instant}(${value.getTime()}L)`;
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

/** A time without the narrow space around "PM", which only some Node versions write. */
const plainSpaces = (text: string, source: string): string =>
  /:(?:date)?time\b/.test(source) ? text.replaceAll(/\u202F(?=\p{L})/gu, " ") : text;

/** The Kotlin file of expectations; `check` sees each one as it is made. */
export const expectationsOf = Effect.fn("expectationsOf")(function* <E, R>(
  { object, instant, taken }: Settings,
  samples: ReadonlyArray<Sample>,
  project: Lowering.Project,
  check: (
    id: string,
    locale: string,
    params: Inputs,
    expected: string,
  ) => Effect.Effect<void, E, R>,
) {
  const functions = yield* Effect.forEach(
    Array.zip(samples, project.messages),
    ([sample, message], index) => {
      const names = namesOf(message, kotlinIdentifier, taken);
      const [path, name] = pathOf(sample.id);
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
              yield* check(message.id, locale, coerced, expected);

              const args = Array.map(message.params, (param) =>
                Option.match(Record.get(coerced, param.name), {
                  onNone: () => "",
                  onSome: (value) =>
                    `${names[param.name] ?? ""} = ${kotlinLiteral(value, paramType(param), instant.make)}`,
                }),
              );
              return `        Expectation(${kotlinString(locale)}, ${kotlinString(sample.id)}, ${kotlinString(plainSpaces(expected, sample.locales[own.from] ?? ""))}) { ${Array.join([object, ...path, name], ".")}(${Array.join(["it", ...args], ", ")}) },\n`;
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

  return {
    [`${object}Expectations.kt`]: `// Generated by the Android target's tests from the reference formatter. Do not edit.
package com.example.basket

import com.example.basket.l10n.${object}
import ${instant.name}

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
`,
  };
});
