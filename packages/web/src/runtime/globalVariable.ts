import type { Locale } from "./generated";

let current: Locale | undefined;

/** @internal */
export const readGlobal = (): Locale | undefined => current;
/** @internal */
export const writeGlobal = (locale: Locale): void => {
  current = locale;
};
