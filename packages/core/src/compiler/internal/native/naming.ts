// Names and comments in generated code.
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as String from "effect/String";
import type * as Lowering from "../../Lowering";

/** What a message tells its translators and callers: its description, then its context. */
export const commentOf = (message: Lowering.Message): Option.Option<string> => {
  const parts = Array.getSomes([
    Option.fromUndefinedOr(message.description),
    Option.map(Option.fromUndefinedOr(message.context), (context) => `Context: ${context}`),
  ]);
  return Array.isReadonlyArrayEmpty(parts) ? Option.none() : Option.some(Array.join(parts, "\n\n"));
};

/**
 * A name in `lowerCamelCase`, or `UpperCamelCase` for a type; empty when it
 * has no letter or digit.
 */
export const camelCase = (name: string, upper = false): string =>
  Array.join(
    Array.map(Array.filter(name.split(/[^\p{L}\p{N}]+/u), String.isNonEmpty), (word, index) =>
      index === 0 && !upper
        ? `${word.charAt(0).toLowerCase()}${word.slice(1)}`
        : `${word.charAt(0).toUpperCase()}${word.slice(1)}`,
    ),
    "",
  );

/** Distinct names for a message's parameters, by NFC parameter name, each `identifier`'s unless it is reserved or one before it has that. */
export const namesOf = (
  message: Lowering.Message,
  identifier: (name: string) => string,
  reserved: ReadonlyArray<string> = [],
): Record.ReadonlyRecord<string, string> =>
  Array.reduce(message.params, Record.empty<string, string>(), (names, param) => {
    const base = identifier(param.name);
    const taken = [...reserved, ...Record.values(names)];
    const free = (name: string) => !Array.contains(taken, name);
    const name = free(base)
      ? base
      : Option.getOrElse(
          Array.findFirst(
            Array.map(Array.range(2, taken.length + 2), (index) => `${base}${index}`),
            free,
          ),
          () => base,
        );
    return Record.set(names, param.name.normalize("NFC"), name);
  });
