import { type Locale, patterns } from "./generated";
import { getLocale, isLocale } from "./locale";
import { base } from "./urlBase";

// Fills a URLPattern pathname with a match's groups: named groups by name,
// regexp groups and wildcards by their index. A group with an optional
// modifier and no value drops, with the `/` before it, as URLPattern's
// implicit prefix does; so does a `{...}?` block that misses a group.
const fill = (pattern: string, groups: Readonly<Record<string, string | undefined>>): string => {
  let position = 0;
  let index = 0;
  const modifier = (): string =>
    "?*+".includes(pattern[position] || " ") ? pattern[position++]! : "";
  const regexp = (): void => {
    let depth = 0;
    do {
      if (pattern[position] === "\\") position++;
      else if (pattern[position] === "(") depth++;
      else if (pattern[position] === ")") depth--;
      position++;
    } while (depth > 0 && position < pattern.length);
  };
  const sequence = (close?: string): { readonly out: string; readonly complete: boolean } => {
    let out = "";
    let complete = true;
    let slash = false;
    while (position < pattern.length && pattern[position] !== close) {
      const ch = pattern[position];
      let key: string;
      if (ch === "\\") {
        out += pattern[position + 1];
        position += 2;
        slash = false;
        continue;
      }
      if (ch === "{") {
        position++;
        const inner = sequence("}");
        position++;
        const optional = modifier() !== "";
        if (inner.complete || !optional) {
          out += inner.out;
          complete = complete && inner.complete;
        }
        slash = false;
        continue;
      }
      if (ch === ":") {
        const name = /^:([\p{ID_Start}$_][\p{ID_Continue}$‌‍]*)/u.exec(pattern.slice(position))!;
        key = name[1]!;
        position += name[0].length;
        if (pattern[position] === "(") regexp();
      } else if (ch === "(") {
        regexp();
        key = String(index++);
      } else if (ch === "*") {
        position++;
        key = String(index++);
      } else {
        out += ch;
        position++;
        slash = ch === "/";
        continue;
      }
      const optional = modifier();
      const value = groups[key];
      if (value === undefined || (value === "" && optional !== "")) {
        if (optional === "?" || optional === "*") {
          if (slash) out = out.slice(0, -1);
        } else complete = false;
      } else out += value;
      slash = false;
    }
    return { out, complete };
  };
  return sequence().out;
};
type Route = {
  readonly pattern: string;
  readonly canonical: URLPattern;
  readonly localized: ReadonlyArray<readonly [string, string, URLPattern]>;
};
let compiled: ReadonlyArray<Route> | undefined;
const routes = (): ReadonlyArray<Route> => {
  if (typeof URLPattern === "undefined")
    throw new Error(
      "effect-l10n: the url strategy's pattern mode needs the URLPattern global (Node 24 and current browsers), or a polyfill.",
    );
  if (compiled === undefined)
    compiled = patterns.map((route) => ({
      pattern: route.pattern,
      canonical: new URLPattern({ pathname: route.pattern }),
      localized: Object.entries(route.localized).map(([locale, pathname]) => [
        locale,
        pathname,
        new URLPattern({ pathname }),
      ]),
    }));
  return compiled;
};
const localizedMatch = (pathname: string) => {
  for (const route of routes())
    for (const [locale, , matcher] of route.localized) {
      if (!isLocale(locale)) continue;
      const found = matcher.exec({ pathname });
      if (found !== null) return { route, locale, groups: found.pathname.groups };
    }
  return undefined;
};

/** The locale a URL's path names, by the first localised pattern it matches. */
export const extractLocaleFromUrl = (url: string | URL): Locale | undefined => {
  const found = localizedMatch(new URL(url, base()).pathname);
  return found === undefined ? undefined : found.locale;
};

/** A URL with its canonical path: the pattern of the route its localised path matches. */
export const deLocalizeUrl = (url: string | URL): URL => {
  const next = new URL(url, base());
  const found = localizedMatch(next.pathname);
  if (found !== undefined) next.pathname = fill(found.route.pattern, found.groups);
  return next;
};

/** A URL in a locale, the current one by default: its route's pattern in that locale. */
export const localizeUrl = (url: string | URL, options?: { readonly locale?: Locale }): URL => {
  const locale = options?.locale ?? getLocale();
  const next = deLocalizeUrl(url);
  for (const route of routes()) {
    const found = route.canonical.exec({ pathname: next.pathname });
    if (found === null) continue;
    const localized = route.localized.find(([line]) => line === locale);
    next.pathname = fill(
      localized === undefined ? route.pattern : localized[1],
      found.pathname.groups,
    );
    break;
  }
  return next;
};
