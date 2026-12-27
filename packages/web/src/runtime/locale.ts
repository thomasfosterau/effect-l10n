import {
  baseLocale,
  type Locale,
  locales,
  readLocale,
  requestLocale,
  rightToLeft,
  type Strategy,
  strategy,
  usesUrl,
  writeLocale,
} from "./generated";

/** Whether a value is one of the project's locales. */
export const isLocale = (value: unknown): value is Locale =>
  typeof value === "string" && (locales as ReadonlyArray<string>).includes(value);

let resolved: Locale | undefined;
let resolvedHref: string | undefined;
let getter: (() => Locale) | undefined;
let setter: ((locale: Locale) => void) | undefined;
const listeners = /* @__PURE__ */ new Set<(locale: Locale) => void>();

/** Replaces how the current locale is found, as the SSR middleware does; returns a function that puts back what it replaced. */
export const overwriteGetLocale = (fn: () => Locale): (() => void) => {
  const previous = getter;
  getter = fn;
  resolved = undefined;
  return () => {
    getter = previous;
    resolved = undefined;
  };
};

/** Replaces how the locale is set, for a framework that keeps it in its own state; returns a function that puts back what it replaced. */
export const overwriteSetLocale = (fn: (locale: Locale) => void): (() => void) => {
  const previous = setter;
  setter = fn;
  return () => {
    setter = previous;
  };
};

/** Calls `listener` with each new locale; returns a function that stops it. */
export const onLocaleChange = (listener: (locale: Locale) => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The first of the project's locales that a strategy gives. */
const firstLocale = (from: (name: Strategy) => unknown): Locale => {
  for (const name of strategy) {
    const found = from(name);
    if (isLocale(found)) return found;
  }
  return baseLocale;
};

const displayNames = /* @__PURE__ */ new Map<string, Intl.DisplayNames>();

/**
 * A locale's name for a language switcher, "English (Australia)", in the
 * current locale or in `options.in`: `localeName("de", { in: "de" })` is
 * "Deutsch". A locale it can't name is returned as it is.
 */
export const localeName = (locale: string, options?: { readonly in?: string }): string => {
  const language = options?.in ?? getLocale();
  try {
    let names = displayNames.get(language);
    if (names === undefined) {
      names = new Intl.DisplayNames(language, { type: "language", languageDisplay: "standard" });
      displayNames.set(language, names);
    }
    return names.of(locale) || locale;
  } catch {
    return locale;
  }
};

/** Forgets the resolved locale, so the next `getLocale()` reads the strategies again. */
export const invalidateLocale = (): void => {
  resolved = undefined;
};

/** The current locale: the first strategy that names one of the project's locales, kept until it changes. */
export const getLocale = (): Locale => {
  if (getter !== undefined) return getter();
  if (usesUrl) {
    const href = typeof location === "undefined" ? undefined : location.href;
    if (href !== resolvedHref) {
      resolvedHref = href;
      resolved = undefined;
    }
  }
  if (resolved === undefined) resolved = firstLocale(readLocale);
  return resolved;
};

/** Sets the locale in every strategy that keeps one, then reloads unless `reload` is false. */
export const setLocale = (locale: Locale, options?: { readonly reload?: boolean }): void => {
  if (!isLocale(locale)) return;
  const reload = options === undefined || options.reload !== false;
  const previous = getLocale();
  if (setter !== undefined) {
    setter(locale);
    resolved = undefined;
  } else {
    const navigated = writeLocale(locale, reload);
    resolved = undefined;
    if (reload && !navigated && locale !== previous && typeof location !== "undefined")
      location.reload();
  }
  if (locale !== previous) for (const listener of listeners) listener(locale);
};

/** A request's locale, from the strategies a server can read. */
export const extractLocaleFromRequest = (request: Request): Locale =>
  firstLocale((name) => requestLocale(name, request));

/** A locale's text direction, for `dir`: the current locale's by default. */
export const localeDirection = (locale?: Locale): "ltr" | "rtl" =>
  rightToLeft.includes(locale ?? getLocale()) ? "rtl" : "ltr";
