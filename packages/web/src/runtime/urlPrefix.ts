import { baseLocale, type Locale, locales, prefixBaseLocale } from "./generated";
import { getLocale } from "./locale";
import { canonicalPath, localizePath } from "./pathnames";
import { base } from "./urlBase";

const split = (pathname: string): readonly [Locale | undefined, string] => {
  const segment = pathname.split("/")[1] ?? "";
  const locale = locales.find((candidate) => candidate.toLowerCase() === segment.toLowerCase());
  return locale === undefined
    ? [undefined, pathname]
    : [locale, pathname.slice(segment.length + 1) || "/"];
};

/** The locale a URL names, if any. */
export const extractLocaleFromUrl = (url: string | URL): Locale | undefined => {
  const [locale] = split(new URL(url, base()).pathname);
  return locale !== undefined ? locale : prefixBaseLocale ? undefined : baseLocale;
};

/** A URL without its locale: the base locale's unprefixed, canonical path. */
export const deLocalizeUrl = (url: string | URL): URL => {
  const next = new URL(url, base());
  const [locale, rest] = split(next.pathname);
  next.pathname = canonicalPath(rest, locale === undefined ? baseLocale : locale);
  return next;
};

/** A URL in a locale, the current one by default. */
export const localizeUrl = (url: string | URL, options?: { readonly locale?: Locale }): URL => {
  const locale = options?.locale ?? getLocale();
  const next = deLocalizeUrl(url);
  const path = localizePath(next.pathname, locale);
  next.pathname =
    locale === baseLocale && !prefixBaseLocale ? path : "/" + locale + (path === "/" ? "/" : path);
  return next;
};
