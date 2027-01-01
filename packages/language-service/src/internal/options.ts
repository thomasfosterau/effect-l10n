import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Report } from "./report";

/** What an editor says about the project, and whether the server may run its code. */
const Options = Schema.Struct({
  /** The locale `Message.make` text is in, whose plural rules its variants are checked against. */
  sourceLocale: Schema.optionalKey(Schema.String),
  /** The locales a source message is previewed in. */
  locales: Schema.optionalKey(Schema.Array(Schema.String)),
  /** The names of the project's own functions, which would otherwise be reported as unknown. */
  functions: Schema.optionalKey(Schema.Array(Schema.String)),
  /**
   * Runs the project's config and catalogs, for what the other options leave
   * out and for which translations each message has. Off unless asked for,
   * because it runs the project's code.
   */
  runConfig: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
});

export type Options = typeof Options.Type;

export const defaults: Options = { runConfig: false };

const decode = Schema.decodeUnknownOption(Options);

/** Reads the options an editor gives. */
export const decodeOptions = (given: Schema.Json): Option.Option<Options> => decode(given);

/** What a file's messages are checked and previewed with. */
export interface Settings {
  readonly sourceLocale: string;
  readonly locales: ReadonlyArray<string>;
  readonly functions: ReadonlyArray<string>;
}

const withoutConfig: Settings = { sourceLocale: "en", locales: [], functions: [] };

/** The editor's options first, then the project's config, if it has been run. */
export const settingsOf = (options: Options, report: Option.Option<Report>): Settings => {
  const config = Option.getOrElse(report, () => withoutConfig);
  const sourceLocale = options.sourceLocale ?? config.sourceLocale;
  return {
    sourceLocale,
    locales: options.locales ?? (Option.isSome(report) ? config.locales : [sourceLocale]),
    functions: options.functions ?? config.functions,
  };
};
