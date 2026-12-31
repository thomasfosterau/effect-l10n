/**
 * formatjs's (react-intl's) JSON files: messages in ICU MessageFormat 1 by
 * ID, as `formatjs extract` writes them, or with only their text.
 *
 * @since 0.3.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import type * as Schema from "effect/Schema";
import type { Imported, InvalidFile } from "./Import";
import {
  collect,
  type Converted,
  decodeFile,
  invalid,
  isObject,
  leaves,
  type Parsed,
} from "./internal/read";
import { convertResult, type Options } from "./MessageFormat1";

const convert = (source: string, options: Options): Parsed<Converted> =>
  Result.mapBoth(convertResult(source, options), {
    onFailure: ({ reason }) => reason,
    onSuccess: ({ message, warnings }) => ({
      message,
      warnings: Array.map(warnings, (warning) => warning.message),
    }),
  });

const isDescriptor = (value: Schema.Json): boolean =>
  isObject(value) && Predicate.isString(value["defaultMessage"]);

const convertValue = (value: Schema.Json, options: Options): Parsed<Converted> => {
  if (Predicate.isString(value)) return convert(value, options);
  if (!isObject(value) || !Predicate.isString(value["defaultMessage"])) {
    return invalid(0, "a message's text, or an object with its `defaultMessage`");
  }
  const description = Option.liftPredicate(value["description"], Predicate.isString);
  return Result.map(convert(value["defaultMessage"], options), (converted) =>
    Option.match(description, {
      onNone: () => converted,
      onSome: (text) => ({ ...converted, description: text }),
    }),
  );
};

/**
 * Reads a file's messages. An object without a `defaultMessage` is a
 * namespace.
 *
 * @category reading
 * @since 0.3.0
 */
export const read = (text: string, options: Options = {}): Effect.Effect<Imported, InvalidFile> =>
  Effect.map(decodeFile(text), (json) =>
    collect(
      Array.map(leaves(json, isDescriptor), ({ key, value }) => [
        key,
        convertValue(value, options),
      ]),
    ),
  );
