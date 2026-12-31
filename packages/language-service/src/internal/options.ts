import * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** What an editor is told about the project, since its config isn't run. */
const Options = Schema.Struct({
  /** The locale `Message.make` text is in, whose plural rules its variants are checked against. */
  sourceLocale: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("en"))),
  /** The locales a source message is previewed in; `sourceLocale` alone by default. */
  locales: Schema.optionalKey(Schema.Array(Schema.String)),
  /** The names of the project's own functions, which would otherwise be reported as unknown. */
  functions: Schema.Array(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
});

export type Options = typeof Options.Type;

export const defaults: Options = { sourceLocale: "en", functions: [] };

const decode = Schema.decodeUnknownOption(Options);

/** Reads the options an editor or `tsconfig.json` gives. */
export const decodeOptions = (given: Schema.Json): Option.Option<Options> => decode(given);
