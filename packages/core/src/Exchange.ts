/**
 * What `effect-l10n export` hands a translation tool and `import` reads
 * back, whatever format the tool takes. A {@link Format} writes and reads
 * one; the config lists the ones a project uses.
 *
 * @since 0.3.0
 */
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Pattern } from "./messageformat/DataModel";
import type { State } from "./Translation";

/**
 * How far a translation has got, for a tool: a stale one is `new` again.
 *
 * @category models
 * @since 0.3.0
 */
export type Progress = Exclude<State, "stale">;

/**
 * Something for the translator to read, such as the message's description.
 *
 * @category models
 * @since 0.3.0
 */
export interface Note {
  /** What it is about, such as `description` or `context`. */
  readonly category: string;
  readonly text: string;
}

/**
 * One text to translate: the whole message, or one of its variants.
 *
 * @category models
 * @since 0.3.0
 */
export interface Case {
  /**
   * The variant's keys, as letters, digits, `-`, `_` and `.`: `few`, or
   * `one.other` for two selectors. `other` for a message without variants.
   */
  readonly id: string;
  readonly source: Pattern;
  /** Its translation, if it has one. */
  readonly target: Option.Option<Pattern>;
  /** Where the translation is in its workflow, if the file says. */
  readonly state: Option.Option<Progress>;
}

/**
 * One message, taken apart for a translator. A message with plurals has a
 * case for every category its target language needs, whether or not the
 * source language has it.
 *
 * @category models
 * @since 0.3.0
 */
export interface Unit {
  /** The message's ID. */
  readonly id: string;
  /** The text it was translated from when the file was written, in MessageFormat 2. */
  readonly source: string;
  /**
   * The translation without its texts: MessageFormat 2 with its
   * declarations and selectors. A format keeps it as it is.
   */
  readonly structure: string;
  /** Whether the source has changed since it was translated. */
  readonly isStale: boolean;
  readonly notes: ReadonlyArray<Note>;
  readonly cases: ReadonlyArray<Case>;
}

/**
 * A locale's messages, as one file holds them.
 *
 * @category models
 * @since 0.3.0
 */
export interface Document {
  readonly sourceLocale: string;
  readonly locale: string;
  readonly units: ReadonlyArray<Unit>;
}

/**
 * A message in a file that can't be read, such as one whose placeholder the
 * tool lost.
 *
 * @category models
 * @since 0.3.0
 */
export interface Problem {
  readonly id: string;
  readonly details: string;
}

/**
 * What a format read from a file. A unit's `notes` may be empty: nothing
 * reads them back.
 *
 * @category models
 * @since 0.3.0
 */
export interface Reading extends Document {
  readonly problems: ReadonlyArray<Problem>;
}

/**
 * Nothing was exported or imported: the files' path won't do, or one of
 * them can't be written or read.
 *
 * @category errors
 * @since 0.3.0
 */
export class ExchangeError extends Schema.TaggedError<
  ExchangeError,
  { readonly brand: unique symbol }
>()("ExchangeError", { details: Schema.String }) {
  override get message(): string {
    return this.details;
  }
}

/**
 * A file format translation tools read and write.
 *
 * @category models
 * @since 0.3.0
 */
export interface Format {
  readonly name: string;
  /** The extensions of its files, such as `.xlf`, which say that a path is in it. */
  readonly extensions: ReadonlyArray<string>;
  /** A locale's messages as one file's text. */
  readonly write: (document: Document) => Effect.Effect<string, ExchangeError>;
  /** What one file's text holds. A message it can't read is one of `problems`. */
  readonly read: (text: string) => Effect.Effect<Reading, ExchangeError>;
}
