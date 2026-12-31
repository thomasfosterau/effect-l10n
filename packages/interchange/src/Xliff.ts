/**
 * XLIFF 2, the OASIS standard that translation tools read and write: a
 * `<unit>` per message, with a `<segment>` for each of its variants, its
 * placeholders and markup as codes a tool protects, and its state.
 *
 * @since 0.3.0
 */
import { ExchangeError, type Format, type Reading } from "@thomasfosterau/effect-l10n/Exchange";
import * as Xml from "@thomasfosterau/effect-xml/Xml";
import * as Effect from "effect/Effect";
import { documentOf } from "./internal/reader";
import { elementOf, prefixes } from "./internal/writer";

const write: Format["write"] = (document) =>
  elementOf(document).pipe(
    Effect.flatMap((root) =>
      Xml.Writer.serialize(root, { declaration: true, indent: 2, prefixes }),
    ),
    Effect.mapBoth({
      onFailure: (error) => new ExchangeError({ details: error.message }),
      onSuccess: (text) => `${text}\n`,
    }),
  );

const read = (text: string): Effect.Effect<Reading, ExchangeError> =>
  Xml.parse(text).pipe(
    Effect.mapError(
      (error) => new ExchangeError({ details: `it isn't well-formed XML: ${error.message}` }),
    ),
    Effect.flatMap(({ root }) => documentOf(root)),
  );

/**
 * XLIFF 2 for the config's `exchange`, for paths that end in `.xlf` or
 * `.xliff`. It writes version 2.0, which every tool that knows XLIFF 2
 * reads, and reads any 2.x.
 *
 * @category constructors
 * @since 0.3.0
 */
export const xliff2 = (): Format => ({
  name: "XLIFF 2",
  extensions: [".xlf", ".xliff"],
  write,
  read,
});
