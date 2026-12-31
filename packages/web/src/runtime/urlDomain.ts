import { baseLocale, domains, type Locale, locales } from "./generated";
import { getLocale } from "./locale";
import { canonicalPath, localizePath } from "./pathnames";
import { base } from "./urlBase";

const localeOfHost = (host: string): Locale | undefined =>
  locales.find((locale) => domains[locale] === host);

/** The locale a URL's host names, if any. */
export const extractLocaleFromUrl = (url: string | URL): Locale | undefined =>
  localeOfHost(new URL(url, base()).host);

/** A URL on the base locale's domain, with its canonical path. */
export const deLocalizeUrl = (url: string | URL): URL => {
  const next = new URL(url, base());
  next.pathname = canonicalPath(next.pathname, localeOfHost(next.host) ?? baseLocale);
  const host = domains[baseLocale];
  if (host !== undefined) next.host = host;
  return next;
};

/** A URL on a locale's domain, the current locale's by default. */
export const localizeUrl = (url: string | URL, options?: { readonly locale?: Locale }): URL => {
  const locale = options?.locale ?? getLocale();
  const next = deLocalizeUrl(url);
  next.pathname = localizePath(next.pathname, locale);
  const host = domains[locale];
  if (host !== undefined) next.host = host;
  return next;
};
