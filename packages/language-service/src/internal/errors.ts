import * as Schema from "effect/Schema";

/** TypeScript couldn't be asked to parse a file, or stopped before it answered. */
export class ParseError extends Schema.TaggedError<ParseError, { readonly brand: unique symbol }>()(
  "ParseError",
  { cause: Schema.Defect() },
) {}

/** A project's translations couldn't be read, such as when its config doesn't load. */
export class StatusError extends Schema.TaggedError<
  StatusError,
  { readonly brand: unique symbol }
>()("StatusError", { details: Schema.String }) {}

/** The editor told the server to exit without first asking it to shut down. */
export class ExitedEarly extends Schema.TaggedError<
  ExitedEarly,
  { readonly brand: unique symbol }
>()("ExitedEarly", {}) {}
