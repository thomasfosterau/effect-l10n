import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Formatter } from "@thomasfosterau/effect-l10n/messageformat/Formatter";
import {
  DraftFunctions,
  FunctionRegistry,
} from "@thomasfosterau/effect-l10n/messageformat/FunctionRegistry";

/** The engine's formatter and functions. */
export const services = Effect.all(
  { formatter: Formatter, registry: FunctionRegistry },
  { concurrency: 1 },
);

export type Services = Effect.Success<typeof services>;

// Draft functions are on because every target takes them.
export const layer = Formatter.layer.pipe(
  Layer.provideMerge(FunctionRegistry.layer),
  Layer.provide(Layer.succeed(DraftFunctions, true)),
);
