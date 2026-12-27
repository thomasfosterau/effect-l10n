import { type Locale, localStorageKey } from "./generated";

const storage = <A>(f: () => A): A | undefined => {
  try {
    return typeof localStorage === "undefined" ? undefined : f();
  } catch {
    return undefined;
  }
};

/** @internal */
export const readStorage = (): string | null | undefined =>
  storage(() => localStorage.getItem(localStorageKey));
/** @internal */
export const writeStorage = (locale: Locale): void =>
  storage(() => localStorage.setItem(localStorageKey, locale));
