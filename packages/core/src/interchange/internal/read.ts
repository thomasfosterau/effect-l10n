// What the importers share: a JSON file's messages by key, and the result.
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as DataModel from "../../messageformat/DataModel";
import {
  DuplicateId,
  type Entry,
  idOf,
  ImportError,
  type Imported,
  InvalidFile,
  type Reason,
} from "../Import";
import { InvalidSyntax, UnsupportedFeature } from "../MessageFormat1Error";

export type Parsed<A> = Result.Result<A, Reason>;

export const unsupported = (offset: number, feature: string): Parsed<never> =>
  Result.fail(new UnsupportedFeature({ offset, feature }));

export const invalid = (offset: number, expected: string): Parsed<never> =>
  Result.fail(new InvalidSyntax({ offset, expected }));

/** The texts that a message is made of, checked for the character MessageFormat 2 can't write. */
export const checkTexts = (texts: ReadonlyArray<string>): Parsed<void> =>
  Option.match(
    Array.findFirst(texts, (text) => text.includes("\0")),
    {
      onNone: () => Result.succeed(undefined),
      onSome: (text) => invalid(text.indexOf("\0"), "a character other than U+0000"),
    },
  );

/** A message before it has an ID. */
export interface Converted {
  readonly message: DataModel.Message;
  readonly warnings: ReadonlyArray<string>;
  readonly description?: string;
}

export interface Leaf {
  readonly key: string;
  readonly value: Schema.Json;
}

export const isObject = Schema.is(Schema.JsonObject);
const isArray = Schema.is(Schema.Array(Schema.Json));
export const isList = (value: Schema.Json): value is Schema.JsonArray => isArray(value);

/** The values under an object that aren't objects of more values, with their paths as keys. */
export const leaves = (
  json: Schema.JsonObject,
  isLeaf: (value: Schema.Json) => boolean,
  parent = "",
): ReadonlyArray<Leaf> =>
  Array.flatMap(Record.toEntries(json), ([name, value]) => {
    const key = `${parent}${name}`;
    return isObject(value) && !isLeaf(value) ? leaves(value, isLeaf, `${key}.`) : [{ key, value }];
  });

const decode = Schema.decodeEffect(Schema.fromJsonString(Schema.JsonObject));

/** A file's JSON, without the `$schema` an editor reads. */
export const decodeFile = (text: string): Effect.Effect<Schema.JsonObject, InvalidFile> =>
  decode(text).pipe(
    Effect.mapBoth({
      onSuccess: (json) => Record.remove(json, "$schema"),
      onFailure: (error) => new InvalidFile({ details: error.message }),
    }),
  );

/** Gives the messages their IDs. The first message with an ID keeps it. */
export const collect = (
  results: ReadonlyArray<readonly [key: string, result: Parsed<Converted>]>,
): Imported => {
  const [converted, failed] = Array.partition(results, ([key, result]) =>
    Result.mapBoth(result, {
      onFailure: (reason) => new ImportError({ key, reason }),
      onSuccess: (message): Entry => ({ key, id: idOf(key), ...message }),
    }),
  );
  const owners = Record.fromEntries(
    Array.map(Array.reverse(converted), ({ id, key }) => [id, key] as const),
  );
  const [entries, duplicates] = Array.partition(converted, (entry) => {
    const other = Option.getOrElse(Record.get(owners, entry.id), () => entry.key);
    return other === entry.key
      ? Result.succeed(entry)
      : Result.fail(
          new ImportError({
            key: entry.key,
            reason: new DuplicateId({ id: entry.id, other }),
          }),
        );
  });
  return { entries, failures: [...failed, ...duplicates] };
};
