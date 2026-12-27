// Names and comments in generated code.
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import * as Str from "effect/String";
import type * as Lowering from "../../Lowering";

/** What a message tells its translators and callers: its description, then its context. */
export const commentOf = (message: Lowering.Message): Option.Option<string> => {
  const parts = Arr.getSomes([
    Option.fromUndefinedOr(message.description),
    Option.map(Option.fromUndefinedOr(message.context), (context) => `Context: ${context}`),
  ]);
  return Arr.isReadonlyArrayEmpty(parts) ? Option.none() : Option.some(Arr.join(parts, "\n\n"));
};

/**
 * A name in `lowerCamelCase`, or `UpperCamelCase` for a type; empty when it
 * has no letter or digit.
 */
export const camelCase = (name: string, upper = false): string =>
  Arr.join(
    Arr.map(Arr.filter(name.split(/[^\p{L}\p{N}]+/u), Str.isNonEmpty), (word, i) =>
      i === 0 && !upper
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
): R.ReadonlyRecord<string, string> =>
  Arr.reduce(message.params, R.empty<string, string>(), (names, p) => {
    const base = identifier(p.name);
    const taken = [...reserved, ...R.values(names)];
    const free = (name: string) => !Arr.contains(taken, name);
    const name = free(base)
      ? base
      : Option.getOrElse(
          Arr.findFirst(
            Arr.map(Arr.range(2, taken.length + 2), (i) => `${base}${i}`),
            free,
          ),
          () => base,
        );
    return R.set(names, p.name.normalize("NFC"), name);
  });
