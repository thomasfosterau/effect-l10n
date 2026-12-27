import { baseLocale, type Locale, locales } from "./generated";
import { base } from "./urlBase";
// The three modes export the same functions; the target emits the configured one.
import { deLocalizeUrl, extractLocaleFromUrl, localizeUrl } from "./urlPrefix";

const isAbsolute = (href: string): boolean => /^[a-z][a-z\d+.-]*:/i.test(href);
const relative = (url: URL, from: string): string =>
  url.origin === new URL(from).origin ? url.pathname + url.search + url.hash : url.href;

/** An href in a locale, the current one by default: relative stays relative when it stays on this origin. */
export const localizeHref = (href: string, options?: { readonly locale?: Locale }): string => {
  const url = localizeUrl(href, options);
  return isAbsolute(href) ? url.href : relative(url, base());
};

/** An href without its locale. */
export const deLocalizeHref = (href: string): string => {
  const url = deLocalizeUrl(href);
  return isAbsolute(href) ? url.href : relative(url, base());
};

/** The URL in every locale, and `x-default`, for `<link rel="alternate" hreflang>`. */
export const alternates = (
  url: string | URL,
): ReadonlyArray<{ readonly hreflang: Locale | "x-default"; readonly href: string }> => [
  ...locales.map((locale) => ({ hreflang: locale, href: localizeUrl(url, { locale }).href })),
  { hreflang: "x-default", href: localizeUrl(url, { locale: baseLocale }).href },
];

/** @internal */
export const readUrl = (): Locale | undefined =>
  typeof location === "undefined" ? undefined : extractLocaleFromUrl(location.href);
/**
 * Goes to the page's URL in a locale; whether that loads or shows another.
 *
 * @internal
 */
export const writeUrl = (locale: Locale, reload: boolean): boolean => {
  if (typeof location === "undefined") return false;
  const next = localizeUrl(location.href, { locale }).href;
  if (next === location.href) return false;
  if (reload) location.href = next;
  else history.pushState(null, "", next);
  return true;
};
