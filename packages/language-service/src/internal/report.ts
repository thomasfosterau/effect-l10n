/**
 * What a project's config and translations say, as the process that runs the
 * project's config tells the server.
 */
import * as Status from "@thomasfosterau/effect-l10n/Coverage";
import * as Schema from "effect/Schema";

export const configFile = "effect-l10n.config.ts";

/** One source message, by the catalog file it is in and its text. */
const Entry = Schema.Struct({
  file: Schema.String,
  text: Schema.String,
  /** Its status in each locale it is translated into, in the config's order. */
  statuses: Schema.Array(Schema.Struct({ locale: Schema.String, status: Status.Status })),
});

export type Entry = typeof Entry.Type;

/** It is written on one line, the last, since the project's code may write others. */
export const Report = Schema.fromJsonString(
  Schema.Struct({
    sourceLocale: Schema.String,
    /** The config's locales, the source locale among them. */
    locales: Schema.Array(Schema.String),
    /** The names of the project's own functions. */
    functions: Schema.Array(Schema.String),
    messages: Schema.Array(Entry),
  }),
);

export type Report = typeof Report.Type;
