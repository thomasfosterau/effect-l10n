import type { Locale } from "./generated";
import { negotiate } from "./negotiate";

/** @internal */
export const readLanguages = (): Locale | undefined =>
  typeof navigator === "undefined"
    ? undefined
    : negotiate(navigator.languages || [navigator.language]);
