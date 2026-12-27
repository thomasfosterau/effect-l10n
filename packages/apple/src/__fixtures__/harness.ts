// The compiler's test kit with the Apple target, for the tests.
import * as Testing from "@thomasfosterau/effect-l10n/compiler/Testing";
import { type Options, target } from "../AppleTarget";

/** A lowered project of messages. */
export const project = (sources: ReadonlyArray<Testing.Source>, settings?: Testing.Settings) =>
  Testing.project(target, sources, settings);

/** Compiles messages with the given options to the Apple target's files. */
export const emit = (
  sources: ReadonlyArray<Testing.Source>,
  options: typeof Options.Encoded = {},
  settings?: Testing.Settings,
) => Testing.emit(target, options, sources, settings);
