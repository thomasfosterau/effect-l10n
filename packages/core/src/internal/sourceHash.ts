import * as Array from "effect/Array";
import * as Hash from "effect/Hash";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as DataModel from "../messageformat/DataModel";
import { parseResult } from "../messageformat/Parser";

// The stored format is specified in ADR 0021. Changing what goes into a hash,
// or the algorithm, needs a new prefix and a rule for reading the old one.
const version = "1:";

const quote = Schema.encodeSync(Schema.fromJsonString(Schema.String));

const byKey = Order.mapInput(Order.String, ([key]: readonly [string, Schema.Json]) => key);

const isArray = (value: Schema.Json): value is ReadonlyArray<Schema.Json> => Array.isArray(value);

/** JSON with each object's keys sorted, and without the spans, which say where a node was written. */
const canonical = (value: Schema.Json): string => {
  if (Predicate.isString(value)) return quote(value);
  if (value === null || Predicate.isNumber(value) || Predicate.isBoolean(value))
    return String(value);
  if (isArray(value)) return `[${Array.join(Array.map(value, canonical), ",")}]`;
  const entries = Array.filter(Record.toEntries(value), ([key]) => key !== "span");
  return `{${Array.join(
    Array.map(Array.sort(entries, byKey), ([key, field]) => `${quote(key)}:${canonical(field)}`),
    ",",
  )}}`;
};

const encode = Schema.encodeSync(Schema.toCodecJson(DataModel.Message));

const encoder = /* @__PURE__ */ new TextEncoder();

/** 64-bit FNV-1a over the text's UTF-8 bytes. */
const digest = (text: string): string =>
  encoder
    .encode(text)
    .reduce(
      (hash, byte) => BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n),
      0xcbf29ce484222325n,
    )
    .toString(16)
    .padStart(16, "0");

/** The hash of plain text, such as a message's context. */
export const hashText = (text: string): string => `${version}${digest(text)}`;

/** The hash of a message's data model, whatever way it is written. */
export const hashModel = (message: DataModel.Message): string =>
  hashText(canonical(encode(message)));

/** The hash of a message's source; one that doesn't parse is hashed as text. */
export const hashSource = (source: string): string =>
  Result.match(parseResult(source), {
    onFailure: () => hashText(source),
    onSuccess: hashModel,
  });

/** The hash as 0.2.0 and earlier wrote it, of the source text itself. */
const hashUnversioned = (source: string): string =>
  (Hash.string(source) >>> 0).toString(16).padStart(8, "0");

/** Whether a recorded hash, in this format or the unversioned one, is of `source`. */
export const isHashOf = (recorded: string, source: string, current: string): boolean =>
  recorded === current || (!recorded.includes(":") && recorded === hashUnversioned(source));
