/**
 * What reading another library's messages gives: each message in
 * MessageFormat 2, and the ones that couldn't be converted.
 *
 * @since 0.3.0
 */
import * as Array from "effect/Array";
import * as Schema from "effect/Schema";
import type * as DataModel from "../messageformat/DataModel";
import { InvalidSyntax, UnsupportedFeature } from "./MessageFormat1Error";

/**
 * A message from another library's file.
 *
 * @category models
 * @since 0.3.0
 */
export interface Entry {
  /** The message's key in the file, the keys above it joined with dots. */
  readonly key: string;
  /** The key as a message ID: see {@link idOf}. */
  readonly id: string;
  readonly message: DataModel.Message;
  /** The note for translators, if the file has one. */
  readonly description?: string;
  /** What the message does differently now. */
  readonly warnings: ReadonlyArray<string>;
}

/**
 * Two keys give the same message ID; the second isn't imported.
 *
 * @category reasons
 * @since 0.3.0
 */
export class DuplicateId extends Schema.TaggedError<
  DuplicateId,
  { readonly brand: unique symbol }
>()("DuplicateId", { id: Schema.String, other: Schema.String }) {
  override get message(): string {
    return `The message ID \`${this.id}\` is already \`${this.other}\``;
  }
}

/**
 * Why a message wasn't imported. An offset is into the text that has the
 * problem.
 *
 * @category reasons
 * @since 0.3.0
 */
export const Reason = Schema.Union([InvalidSyntax, UnsupportedFeature, DuplicateId]).pipe(
  Schema.toTaggedUnion("_tag"),
);

/**
 * @category reasons
 * @since 0.3.0
 */
export type Reason = typeof Reason.Type;

/**
 * A message wasn't imported; `reason` says why.
 *
 * @category errors
 * @since 0.3.0
 */
export class ImportError extends Schema.TaggedError<
  ImportError,
  { readonly brand: unique symbol }
>()("ImportError", { key: Schema.String, reason: Reason }) {
  override get message(): string {
    return `${this.key}: ${this.reason.message}`;
  }
}

/**
 * The file isn't a JSON object.
 *
 * @category errors
 * @since 0.3.0
 */
export class InvalidFile extends Schema.TaggedError<
  InvalidFile,
  { readonly brand: unique symbol }
>()("InvalidFile", { details: Schema.String }) {
  override get message(): string {
    return this.details;
  }
}

/**
 * A file's messages, and why any others weren't imported.
 *
 * @category models
 * @since 0.3.0
 */
export interface Imported {
  readonly entries: ReadonlyArray<Entry>;
  readonly failures: ReadonlyArray<ImportError>;
}

const segmentOf = (segment: string): string => {
  const name = segment.replaceAll(/[^A-Za-z0-9_]/g, "_");
  return /^[A-Za-z]/.test(name) ? name : `m_${name}`;
};

/**
 * A key as a message ID. Dots still separate its parts, a character an ID
 * can't have becomes `_`, and a part that doesn't start with a letter gets
 * `m_` in front: `nav.sign-in` is `nav.sign_in`, and `steps.0` is
 * `steps.m_0`.
 *
 * @category converting
 * @since 0.3.0
 */
export const idOf = (key: string): string => Array.join(Array.map(key.split("."), segmentOf), ".");
