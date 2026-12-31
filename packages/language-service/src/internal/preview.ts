/**
 * What a message reads as in a locale, with sample values for its parameters:
 * one row for a plain message, and one for each variant of a `.match`.
 */
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as DataModel from "@thomasfosterau/effect-l10n/messageformat/DataModel";
import type { Formatter } from "@thomasfosterau/effect-l10n/messageformat/Formatter";
import * as Params from "@thomasfosterau/effect-l10n/messageformat/Params";

export interface Row {
  /** The variant's keys; empty for a message without variants. */
  readonly keys: string;
  readonly text: string;
}

type Value = string | number | ReadonlyArray<string>;

const samples: Record.ReadonlyRecord<string, Array.NonEmptyReadonlyArray<Value>> = {
  number: [1234.5],
  integer: [1234],
  offset: [5],
  percent: [0.25],
  currency: [1234.5],
  unit: [5],
  datetime: ["2026-01-31T15:04:05"],
  date: ["2026-01-31T15:04:05"],
  time: ["2026-01-31T15:04:05"],
  "l10n:list": [["Ana", "Ben", "Cy"]],
  "l10n:relativeTime": [3],
};

/** Numbers that between them are in every plural category of every language. */
const plurals: Array.NonEmptyReadonlyArray<number> = [
  1, 2, 3, 5, 0, 4, 6, 7, 8, 11, 21, 100, 1_000_000, 1.5, 0.01, 0.02, 0.05,
];

const isPlural = (functions: ReadonlyArray<string>): boolean =>
  Array.some(functions, (name) => Array.contains(["number", "integer", "offset", "percent"], name));

/** The keys written in a `.match`, which are values its selectors may have. */
const literalKeys = (message: DataModel.SelectMessage): ReadonlyArray<string> =>
  Array.dedupe(
    Array.filterMap(
      Array.flatMap(message.variants, ({ keys }) => keys),
      (key) => (key.type === "literal" ? Result.succeed(key.value) : Result.failVoid),
    ),
  );

const numbersIn = (keys: ReadonlyArray<string>): ReadonlyArray<number> =>
  Array.filter(Array.map(keys, Number), Number.isFinite);

/** The most combinations of values to try for a message's variants. */
const limit = 2_000;

type Values = Record.ReadonlyRecord<string, Value>;

const none: ReadonlyArray<Values> = [{}];

const combinations = (
  candidates: ReadonlyArray<readonly [name: string, values: ReadonlyArray<Value>]>,
): ReadonlyArray<Values> =>
  Array.reduce(candidates, none, (all, [name, values]) =>
    Array.take(
      Array.flatMap(all, (chosen) => Array.map(values, (value) => ({ ...chosen, [name]: value }))),
      limit,
    ),
  );

/** A message's parameters with the values to try for each. */
const candidatesOf = (message: DataModel.Message) => {
  const keys = message.type === "select" ? literalKeys(message) : [];
  return Array.map(Params.params(message), ({ name, functions }) => {
    const usual = Option.getOrElse(
      Option.flatMap(Array.head(functions), (fn) => Record.get(samples, fn)),
      (): Array.NonEmptyReadonlyArray<Value> => [name],
    );
    if (message.type === "message") return [name, usual] as const;
    return isPlural(functions)
      ? ([name, Array.dedupe([...plurals, ...numbersIn(keys)])] as const)
      : ([
          name,
          [
            ...usual,
            ...(Array.isReadonlyArrayEmpty(functions) || Array.contains(functions, "string")
              ? keys
              : []),
          ],
        ] as const);
  });
};

/**
 * Formats a message as each of its variants, with the first sample values that
 * select it. A variant that none of them selects has no row.
 */
export const preview = (
  formatter: Formatter["Service"],
  message: DataModel.Message,
  locale: string,
): ReadonlyArray<Row> => {
  const read = (source: DataModel.Message, params: Values): string =>
    formatter.formatToString(source, { locale, params, bidiIsolation: "none" }).value;
  const choices = combinations(candidatesOf(message));
  if (message.type === "message") {
    return Array.map(Array.take(choices, 1), (params) => ({
      keys: "",
      text: read(message, params),
    }));
  }
  // The same selection, with each variant's text its own index.
  const probe = new DataModel.SelectMessage({
    declarations: message.declarations,
    selectors: message.selectors,
    variants: Array.map(
      message.variants,
      ({ keys }, index) => new DataModel.Variant({ keys, value: [String(index)] }),
    ),
  });
  const selected = Array.map(choices, (params) => [read(probe, params), params] as const);
  return Array.filterMap(message.variants, (variant, index) =>
    Option.match(
      Array.findFirst(selected, ([chosen]) => chosen === String(index)),
      {
        onNone: () => Result.failVoid,
        onSome: ([, params]) =>
          Result.succeed({
            keys: Array.join(
              Array.map(variant.keys, (key) => (key.type === "literal" ? key.value : "*")),
              " ",
            ),
            text: read(message, params),
          }),
      },
    ),
  );
};
