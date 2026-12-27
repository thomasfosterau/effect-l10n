import { defaultTimeZone } from "./generated";

let zone: string | undefined;
let zoneGetter: (() => string | undefined) | undefined;

/** A time zone as `Intl` names it, or undefined if it doesn't know it. */
export const knownTimeZone = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  try {
    return new Intl.DateTimeFormat("en", { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
};

/** The time zone dates and times are in now: the request's or the page's, else the default; the host's if undefined. */
export const getTimeZone = (): string | undefined => {
  const found = zoneGetter && zoneGetter();
  return found ?? zone ?? defaultTimeZone;
};

/** Sets the page's time zone; undefined, or one `Intl` doesn't know, goes back to the default. */
export const setTimeZone = (timeZone: string | undefined): void => {
  zone = knownTimeZone(timeZone);
};

/** Replaces how the time zone is found, as the SSR middleware does; undefined from `fn` leaves the page's or the default. */
export const overwriteGetTimeZone = (fn: () => string | undefined): void => {
  zoneGetter = fn;
};
