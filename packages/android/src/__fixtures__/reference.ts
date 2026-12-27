// The reference formatter, with the draft functions the Android target formats.
import { Formatter } from "@thomasfosterau/effect-l10n/messageformat/Formatter";
import {
  DraftFunctions,
  FunctionRegistry,
} from "@thomasfosterau/effect-l10n/messageformat/FunctionRegistry";
import * as Layer from "effect/Layer";

export const reference = Formatter.layer.pipe(
  Layer.provide(FunctionRegistry.layer),
  Layer.provide(Layer.succeed(DraftFunctions, true)),
);
