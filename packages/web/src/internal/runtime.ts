// The emitted `runtime.js`: the project's locales and the current locale,
// resolved through the configured strategies in order. Only the configured
// strategies, and the URL helpers only with the `url` strategy, are emitted.
import * as Arr from "effect/Array";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import type { Layout } from "./format";

/**
 * Where the runtime looks for the locale, in order.
 *
 * @category options
 * @since 0.1.0
 */
export const Strategy = Schema.Union([
  Schema.Literals([
    "url",
    "cookie",
    "header",
    "preferredLanguage",
    "localStorage",
    "globalVariable",
    "baseLocale",
  ]),
  Schema.TemplateLiteral(["custom-", Schema.String]),
]);

/**
 * @category options
 * @since 0.1.0
 */
export type Strategy = typeof Strategy.Type;

/** The options the runtime is generated from. */
export interface RuntimeOptions {
  readonly strategy: ReadonlyArray<Strategy>;
  readonly cookie: { readonly name: string; readonly maxAge: number; readonly domain?: string };
  readonly localStorageKey: string;
  readonly url: {
    readonly mode: "prefix" | "domain" | "pattern";
    readonly prefixBaseLocale: boolean;
    readonly domains?: R.ReadonlyRecord<string, string>;
    readonly pathnames: R.ReadonlyRecord<string, R.ReadonlyRecord<string, string>>;
    readonly patterns: ReadonlyArray<{
      readonly pattern: string;
      readonly localized: R.ReadonlyRecord<string, string>;
    }>;
  };
  readonly layout: Layout;
}

/** What the generated code embeds as JSON. */
type Embedded =
  | string
  | number
  | boolean
  | ReadonlyArray<Embedded>
  | { readonly [key: string]: Embedded };

const Json = Schema.fromJsonString(Schema.Unknown);
const json = (value: Embedded): string => Schema.encodeSync(Json)(value);

const has = (options: RuntimeOptions, strategy: Strategy) =>
  Arr.contains(options.strategy, strategy);

const customNames = (options: RuntimeOptions): ReadonlyArray<string> =>
  Arr.filterMap(options.strategy, (s) =>
    Str.startsWith("custom-")(s) ? Result.succeed(s.slice("custom-".length)) : Result.failVoid,
  );

const hasCustom = (options: RuntimeOptions) => Arr.isReadonlyArrayNonEmpty(customNames(options));

const negotiation = (parents: R.ReadonlyRecord<string, string>) => `const truncate = (tag) => {
  const subtags = tag.split("-");
  subtags.pop();
  while (subtags.length > 0 && subtags[subtags.length - 1].length === 1) subtags.pop();
  return subtags.length > 0 ? subtags.join("-") : undefined;
};
${
  R.isEmptyRecord(parents)
    ? "const parentOf = truncate;"
    : `const parents = ${json(parents)};
const parentOf = (tag) => {
  const key = tag.toLowerCase();
  return Object.prototype.hasOwnProperty.call(parents, key) ? parents[key] : truncate(tag);
};`
}

/** RFC 4647 lookup along CLDR parents: the first locale a requested tag, or one of its parents, names. */
export const negotiate = (requested) => {
  for (const range of requested) {
    for (let tag = range; tag !== undefined; tag = parentOf(tag)) {
      const found = locales.find((l) => l.toLowerCase() === tag.toLowerCase());
      if (found !== undefined) return found;
    }
  }
  return undefined;
};`;

const cookieReader = (name: string) => `const cookieFrom = (header) => {
  if (!header) return undefined;
  for (const pair of header.split(";")) {
    const at = pair.indexOf("=");
    if (at > 0 && pair.slice(0, at).trim() === ${json(name)}) {
      try {
        return decodeURIComponent(pair.slice(at + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
};`;

const acceptLanguage = `const acceptLanguage = (header) =>
  (header || "")
    .split(",")
    .map((item, i) => {
      const [tag, ...params] = item.trim().split(";");
      const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
      return { tag: tag.trim(), q: q === undefined ? 1 : Number(q.slice(2)), i };
    })
    .filter((item) => item.tag !== "" && item.tag !== "*" && item.q > 0)
    .sort((a, b) => b.q - a.q || a.i - b.i)
    .map((item) => item.tag);`;

// Fills a URLPattern pathname with a match's groups: named groups by name,
// regexp groups and wildcards by their index. A group with an optional
// modifier and no value drops, with the `/` before it, as URLPattern's
// implicit prefix does; so does a `{...}?` block that misses a group.
const patternHelpers = (
  patterns: RuntimeOptions["url"]["patterns"],
) => String.raw`const patterns = ${json(patterns)};
const fill = (pattern, groups) => {
  let i = 0;
  let index = 0;
  const modifier = () => ("?*+".includes(pattern[i] || " ") ? pattern[i++] : "");
  const regexp = () => {
    let depth = 0;
    do {
      if (pattern[i] === "\\") i++;
      else if (pattern[i] === "(") depth++;
      else if (pattern[i] === ")") depth--;
      i++;
    } while (depth > 0 && i < pattern.length);
  };
  const sequence = (close) => {
    let out = "";
    let complete = true;
    let slash = false;
    while (i < pattern.length && pattern[i] !== close) {
      const ch = pattern[i];
      let key;
      if (ch === "\\") {
        out += pattern[i + 1];
        i += 2;
        slash = false;
        continue;
      }
      if (ch === "{") {
        i++;
        const inner = sequence("}");
        i++;
        const optional = modifier() !== "";
        if (inner.complete || !optional) {
          out += inner.out;
          complete = complete && inner.complete;
        }
        slash = false;
        continue;
      }
      if (ch === ":") {
        const name = /^:([\p{ID_Start}$_][\p{ID_Continue}$‌‍]*)/u.exec(pattern.slice(i));
        key = name[1];
        i += name[0].length;
        if (pattern[i] === "(") regexp();
      } else if (ch === "(") {
        regexp();
        key = String(index++);
      } else if (ch === "*") {
        i++;
        key = String(index++);
      } else {
        out += ch;
        i++;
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
  return sequence(undefined).out;
};
let compiled;
const routes = () => {
  if (typeof URLPattern === "undefined")
    throw new Error("effect-l10n: the url strategy's pattern mode needs the URLPattern global (Node 24 and current browsers), or a polyfill.");
  if (compiled === undefined)
    compiled = patterns.map((route) => ({
      pattern: route.pattern,
      canonical: new URLPattern({ pathname: route.pattern }),
      localized: Object.keys(route.localized).map((locale) => [locale, route.localized[locale], new URLPattern({ pathname: route.localized[locale] })]),
    }));
  return compiled;
};
const localizedMatch = (pathname) => {
  for (const route of routes())
    for (const [locale, , matcher] of route.localized) {
      if (!isLocale(locale)) continue;
      const found = matcher.exec({ pathname });
      if (found !== null) return { route, locale, groups: found.pathname.groups };
    }
  return undefined;
};`;

const urlHelpers = (options: RuntimeOptions): string => {
  const { url } = options;
  const shared = `const pathnames = ${json(url.pathnames)};
const localizePath = (path, locale) =>
  Object.prototype.hasOwnProperty.call(pathnames, path) && pathnames[path][locale] !== undefined ? pathnames[path][locale] : path;
const canonicalPath = (path, locale) => {
  for (const canonical of Object.keys(pathnames)) if (pathnames[canonical][locale] === path) return canonical;
  return path;
};
const base = () => (typeof location === "undefined" ? "http://localhost/" : location.href);
const isAbsolute = (href) => /^[a-z][a-z\\d+.-]*:/i.test(href);
const relative = (url, from) =>
  url.origin === new URL(from).origin ? url.pathname + url.search + url.hash : url.href;`;
  const pattern = `${patternHelpers(url.patterns)}

/** The locale a URL's path names, by the first localised pattern it matches. */
export const extractLocaleFromUrl = (url) => {
  const found = localizedMatch(new URL(url, base()).pathname);
  return found === undefined ? undefined : found.locale;
};

/** A URL with its canonical path: the pattern of the route its localised path matches. */
export const deLocalizeUrl = (url) => {
  const next = new URL(url, base());
  const found = localizedMatch(next.pathname);
  if (found !== undefined) next.pathname = fill(found.route.pattern, found.groups);
  return next;
};

/** A URL in a locale, the current one by default: its route's pattern in that locale. */
export const localizeUrl = (url, options) => {
  const locale = options !== undefined && options.locale !== undefined ? options.locale : getLocale();
  const next = deLocalizeUrl(url);
  for (const route of routes()) {
    const found = route.canonical.exec({ pathname: next.pathname });
    if (found === null) continue;
    const localized = route.localized.find(([l]) => l === locale);
    next.pathname = fill(localized === undefined ? route.pattern : localized[1], found.pathname.groups);
    break;
  }
  return next;
};`;
  const mode =
    url.mode === "pattern"
      ? pattern
      : url.mode === "prefix"
        ? `const prefixBaseLocale = ${json(url.prefixBaseLocale)};
const split = (pathname) => {
  const segment = pathname.split("/")[1];
  const locale = segment === undefined ? undefined : locales.find((l) => l.toLowerCase() === segment.toLowerCase());
  return locale === undefined ? [undefined, pathname] : [locale, pathname.slice(segment.length + 1) || "/"];
};

/** The locale a URL names, if any. */
export const extractLocaleFromUrl = (url) => {
  const [locale] = split(new URL(url, base()).pathname);
  return locale !== undefined ? locale : prefixBaseLocale ? undefined : baseLocale;
};

/** A URL without its locale: the base locale's unprefixed, canonical path. */
export const deLocalizeUrl = (url) => {
  const next = new URL(url, base());
  const [locale, rest] = split(next.pathname);
  next.pathname = canonicalPath(rest, locale === undefined ? baseLocale : locale);
  return next;
};

/** A URL in a locale, the current one by default. */
export const localizeUrl = (url, options) => {
  const locale = options !== undefined && options.locale !== undefined ? options.locale : getLocale();
  const next = deLocalizeUrl(url);
  const path = localizePath(next.pathname, locale);
  next.pathname = locale === baseLocale && !prefixBaseLocale ? path : "/" + locale + (path === "/" ? "/" : path);
  return next;
};`
        : `const domains = ${json(url.domains ?? {})};
const localeOfHost = (host) => locales.find((l) => domains[l] === host);

/** The locale a URL's host names, if any. */
export const extractLocaleFromUrl = (url) => localeOfHost(new URL(url, base()).host);

/** A URL on the base locale's domain, with its canonical path. */
export const deLocalizeUrl = (url) => {
  const next = new URL(url, base());
  const locale = localeOfHost(next.host);
  next.pathname = canonicalPath(next.pathname, locale === undefined ? baseLocale : locale);
  if (domains[baseLocale] !== undefined) next.host = domains[baseLocale];
  return next;
};

/** A URL on a locale's domain, the current locale's by default. */
export const localizeUrl = (url, options) => {
  const locale = options !== undefined && options.locale !== undefined ? options.locale : getLocale();
  const next = deLocalizeUrl(url);
  next.pathname = localizePath(next.pathname, locale);
  if (domains[locale] !== undefined) next.host = domains[locale];
  return next;
};`;
  return `${shared}

${mode}

/** An href in a locale: relative stays relative when it stays on this origin. */
export const localizeHref = (href, options) => {
  const url = localizeUrl(href, options);
  return isAbsolute(href) ? url.href : relative(url, base());
};

/** An href without its locale. */
export const deLocalizeHref = (href) => {
  const url = deLocalizeUrl(href);
  return isAbsolute(href) ? url.href : relative(url, base());
};

/** The URL in every locale, and \`x-default\`, for \`<link rel="alternate" hreflang>\`. */
export const alternates = (url) =>
  locales
    .map((locale) => ({ hreflang: locale, href: localizeUrl(url, { locale }).href }))
    .concat([{ hreflang: "x-default", href: localizeUrl(url, { locale: baseLocale }).href }]);`;
};

/**
 * A strategy's code: how the client reads it, how a server reads a request
 * for it, and how `setLocale` persists to it; `undefined` or empty where it
 * can't.
 */
interface StrategyCode {
  readonly read: string;
  readonly request: string;
  readonly write: string;
}

const strategyCode = (options: RuntimeOptions, strategy: Strategy): StrategyCode => {
  const { cookie } = options;
  const none = { read: "undefined", request: "undefined", write: "" };
  return Match.value(strategy).pipe(
    Match.when("cookie", () => ({
      read: `typeof document === "undefined" ? undefined : cookieFrom(document.cookie)`,
      request: `cookieFrom(request.headers.get("cookie"))`,
      write: `if (typeof document !== "undefined")
      document.cookie = ${json(`${cookie.name}=`)} + encodeURIComponent(locale) + ${json(
        `; path=/; max-age=${cookie.maxAge}; samesite=lax${cookie.domain === undefined ? "" : `; domain=${cookie.domain}`}`,
      )};`,
    })),
    Match.when("localStorage", () => ({
      ...none,
      read: `storage(() => localStorage.getItem(${json(options.localStorageKey)}))`,
      write: `storage(() => localStorage.setItem(${json(options.localStorageKey)}, locale));`,
    })),
    Match.when("preferredLanguage", () => ({
      ...none,
      read: `typeof navigator === "undefined" ? undefined : negotiate(navigator.languages || [navigator.language])`,
    })),
    Match.when("url", () => ({
      read: `typeof location === "undefined" ? undefined : extractLocaleFromUrl(location.href)`,
      request: "extractLocaleFromUrl(request.url)",
      write: `if (typeof location !== "undefined") {
      const next = localizeUrl(location.href, { locale }).href;
      if (next !== location.href) {
        if (reload) location.href = next;
        else history.pushState(null, "", next);
        navigated = true;
      }
    }`,
    })),
    Match.when("globalVariable", () => ({ ...none, read: "current", write: "current = locale;" })),
    Match.when("baseLocale", () => ({ ...none, read: "baseLocale", request: "baseLocale" })),
    Match.when("header", () => ({
      ...none,
      request: `negotiate(acceptLanguage(request.headers.get("accept-language")))`,
    })),
    Match.orElse((custom) => {
      const name = json(custom.slice("custom-".length));
      return {
        read: `custom(clientStrategies, ${name}, (s) => s.getLocale())`,
        request: `custom(serverStrategies, ${name}, (s) => s.getLocale(request))`,
        write: `custom(clientStrategies, ${name}, (s) => s.setLocale && s.setLocale(locale));`,
      };
    }),
  );
};

const loading = `const loaders = /* @__PURE__ */ new Set();

/** Registers a split message's loader; the message modules call it. */
export const registerLoader = (load) => {
  loaders.add(load);
};

/** Loads the imported messages in \`locale\`; formatting in it waits for this. */
export const loadLocale = async (locale) => {
  if (isLocale(locale)) await Promise.all(Array.from(loaders, (load) => load(locale)));
};`;

const timeZones = (
  timeZone: Option.Option<string>,
) => `/** The time zone dates and times are in unless another is set; the host's if undefined. */
export const defaultTimeZone = ${Option.match(timeZone, { onNone: () => "undefined", onSome: json })};

let zone;
let zoneGetter;

/** A time zone as \`Intl\` names it, or undefined if it doesn't know it. */
export const knownTimeZone = (value) => {
  if (typeof value !== "string") return undefined;
  try {
    return new Intl.DateTimeFormat("en", { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
};

/** The time zone dates and times are in now: the request's or the page's, else the default. */
export const getTimeZone = () => {
  const found = zoneGetter && zoneGetter();
  return found ?? zone ?? defaultTimeZone;
};

/** Sets the page's time zone; undefined, or one \`Intl\` doesn't know, goes back to the default. */
export const setTimeZone = (value) => {
  zone = knownTimeZone(value);
};

/** Replaces how the time zone is found, as the SSR middleware does. */
export const overwriteGetTimeZone = (fn) => {
  zoneGetter = fn;
};`;

/** Generated `runtime.js`. */
export const runtimeModule = (
  locales: ReadonlyArray<string>,
  baseLocale: string,
  parents: R.ReadonlyRecord<string, string>,
  rightToLeft: ReadonlyArray<string>,
  timeZone: Option.Option<string>,
  options: RuntimeOptions,
): string => {
  const strategies = Arr.dedupe(options.strategy);
  const usesCookie = has(options, "cookie");
  const usesUrl = has(options, "url");
  const codes = Arr.map(strategies, (s) => [s, strategyCode(options, s)] as const);
  const reads = Arr.map(
    codes,
    ([s, code]) => `      case ${json(s)}: found = ${code.read}; break;`,
  );
  const serverReads = Arr.filterMap(codes, ([s, code]) =>
    code.request === "undefined"
      ? Result.failVoid
      : Result.succeed(`      case ${json(s)}: found = ${code.request}; break;`),
  );
  const writes = Arr.filterMap(codes, ([, code]) =>
    code.write === "" ? Result.failVoid : Result.succeed(`    ${code.write}`),
  );
  const sections = [
    `// Generated by effect-l10n. Do not edit.
/** The project's locales. */
export const locales = ${json(locales)};

/** The locale messages fall back to. */
export const baseLocale = ${json(baseLocale)};

/** Where the locale is looked for, in order. */
export const strategy = ${json(strategies)};

/** Whether a value is one of the project's locales. */
export const isLocale = (value) => typeof value === "string" && locales.includes(value);`,
    negotiation(parents),
    ...(usesCookie ? [cookieReader(options.cookie.name)] : []),
    ...(has(options, "header") ? [acceptLanguage] : []),
    ...(has(options, "localStorage")
      ? [
          `const storage = (f) => {
  try {
    return typeof localStorage === "undefined" ? undefined : f();
  } catch {
    return undefined;
  }
};`,
        ]
      : []),
    ...(hasCustom(options)
      ? [
          `const clientStrategies = /* @__PURE__ */ new Map();
const serverStrategies = /* @__PURE__ */ new Map();
const custom = (registry, name, f) => (registry.has(name) ? f(registry.get(name)) : undefined);

/** Defines a \`custom-<name>\` strategy for the client: \`getLocale()\`, and \`setLocale(locale)\` if it persists. */
export const defineCustomClientStrategy = (name, handler) => {
  clientStrategies.set(name, handler);
  invalidateLocale();
};

/** Defines a \`custom-<name>\` strategy for the server: \`getLocale(request)\`. */
export const defineCustomServerStrategy = (name, handler) => {
  serverStrategies.set(name, handler);
};`,
        ]
      : []),
    ...(usesUrl ? [urlHelpers(options)] : []),
    ...(options.layout === "split" ? [loading] : []),
    `let current;
let resolved;${usesUrl ? "\nlet resolvedHref;" : ""}
let getter;
let setter;
const listeners = /* @__PURE__ */ new Set();

/** Replaces how the current locale is found, as the SSR middleware does; returns a function that undoes it. */
export const overwriteGetLocale = (fn) => {
  const previous = getter;
  getter = fn;
  resolved = undefined;
  return () => void overwriteGetLocale(previous);
};

/** Replaces how the locale is set, for a framework that keeps it in its own state; returns a function that undoes it. */
export const overwriteSetLocale = (fn) => {
  const previous = setter;
  setter = fn;
  return () => void overwriteSetLocale(previous);
};

/** Calls \`listener\` with each new locale; returns a function that stops it. */
export const onLocaleChange = (listener) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const resolveLocale = () => {
  for (const name of strategy) {
    let found;
    switch (name) {
${Arr.join(reads, "\n")}
    }
    if (isLocale(found)) return found;
  }
  return baseLocale;
};

const displayNames = /* @__PURE__ */ new Map();

/** A locale's name for a language switcher, in the current locale or \`options.in\`. */
export const localeName = (locale, options) => {
  const language = options === undefined || options.in === undefined ? getLocale() : options.in;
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

/** Forgets the resolved locale, so the next \`getLocale()\` reads the strategies again. */
export const invalidateLocale = () => {
  resolved = undefined;
};

/** The current locale: the first strategy that names one of the project's locales. */
export const getLocale = () => {
  if (getter !== undefined) return getter();${
    usesUrl
      ? `
  const href = typeof location === "undefined" ? undefined : location.href;
  if (href !== resolvedHref) {
    resolvedHref = href;
    resolved = undefined;
  }`
      : ""
  }
  if (resolved === undefined) resolved = resolveLocale();
  return resolved;
};

/** Sets the locale in every strategy that keeps one, then reloads unless \`reload\` is false. */
export const setLocale = (locale, options) => {
  if (!isLocale(locale)) return;
  const reload = options === undefined || options.reload !== false;
  const previous = getLocale();
  if (setter !== undefined) {
    setter(locale);
    resolved = undefined;
  } else {
    let navigated = false;
${Arr.join(writes, "\n")}
    resolved = undefined;
    if (reload && !navigated && locale !== previous && typeof location !== "undefined") location.reload();
  }
  if (locale !== previous) for (const listener of listeners) listener(locale);
};

/** A request's locale, from the strategies a server can read. */
export const extractLocaleFromRequest = (request) => {
  for (const name of strategy) {
    let found;
    switch (name) {
${Arr.join(serverReads, "\n")}
    }
    if (isLocale(found)) return found;
  }
  return baseLocale;
};`,
    `const rightToLeft = ${json(rightToLeft)};

/** A locale's text direction, for \`dir\`: the current locale's by default. */
export const localeDirection = (locale) =>
  rightToLeft.includes(locale ?? getLocale()) ? "rtl" : "ltr";`,
    timeZones(timeZone),
  ];
  return `${Arr.join(sections, "\n\n")}\n`;
};

/** Generated `runtime.d.ts`. */
export const runtimeDeclarations = (
  locales: ReadonlyArray<string>,
  baseLocale: string,
  options: RuntimeOptions,
): string => {
  const union = Arr.isReadonlyArrayEmpty(locales)
    ? "never"
    : Arr.join(Arr.map(locales, json), " | ");
  const sections = [
    `// Generated by effect-l10n. Do not edit.
/** One of the project's locales. */
export type Locale = ${union};

/** A strategy the runtime reads the locale from. */
export type Strategy = ${Arr.join(Arr.map(Arr.dedupe(options.strategy), json), " | ") || "never"};

/** The project's locales. */
export declare const locales: readonly [${Arr.join(Arr.map(locales, json), ", ")}];

/** The locale messages fall back to. */
export declare const baseLocale: ${json(baseLocale)};

/** Where the locale is looked for, in order. */
export declare const strategy: ReadonlyArray<Strategy>;

/** Whether a value is one of the project's locales. */
export declare const isLocale: (value: unknown) => value is Locale;

/** RFC 4647 lookup along CLDR parents: the first locale a requested tag, or one of its parents, names. */
export declare const negotiate: (requested: ReadonlyArray<string>) => Locale | undefined;

/** The current locale, resolved once and kept until it changes. */
export declare const getLocale: () => Locale;

/**
 * A locale's name for a language switcher, "English (Australia)", in the
 * current locale or in \`options.in\`: \`localeName("de", { in: "de" })\` is
 * "Deutsch". A locale it can't name is returned as it is.
 */
export declare const localeName: (locale: string, options?: { readonly in?: string }) => string;

/** A locale's text direction, for \`dir\`: the current locale's by default. */
export declare const localeDirection: (locale?: Locale) => "ltr" | "rtl";

/** The config's time zone, which dates and times are in unless another is set. */
export declare const defaultTimeZone: string | undefined;

/** The time zone dates and times are in now: the request's or the page's, else the default; the host's if undefined. */
export declare const getTimeZone: () => string | undefined;

/** Sets the page's time zone; undefined, or one \`Intl\` doesn't know, goes back to the default. */
export declare const setTimeZone: (timeZone: string | undefined) => void;

/** Replaces how the time zone is found; undefined from \`fn\` leaves the page's or the default. */
export declare const overwriteGetTimeZone: (fn: () => string | undefined) => void;

/** A time zone as \`Intl\` names it, or undefined if it doesn't know it. */
export declare const knownTimeZone: (value: unknown) => string | undefined;

/** Forgets the resolved locale, so the next \`getLocale()\` reads the strategies again. */
export declare const invalidateLocale: () => void;

/** Sets the locale in every strategy that keeps one, then reloads unless \`reload\` is false. */
export declare const setLocale: (locale: Locale, options?: { readonly reload?: boolean }) => void;

/** Replaces how the current locale is found; returns a function that puts back what it replaced. */
export declare const overwriteGetLocale: (fn: () => Locale) => () => void;

/** Replaces how the locale is set; returns a function that puts back what it replaced. */
export declare const overwriteSetLocale: (fn: (locale: Locale) => void) => () => void;

/** Calls \`listener\` with each new locale; returns a function that stops it. */
export declare const onLocaleChange: (listener: (locale: Locale) => void) => () => void;

/** A request's locale, from the strategies a server can read. */
export declare const extractLocaleFromRequest: (request: Request) => Locale;
${
  options.layout === "split"
    ? `
/** Loads the imported messages in \`locale\`; await it before formatting in that locale. */
export declare const loadLocale: (locale: Locale) => Promise<void>;
`
    : ""
}
/** How a message is formatted. */
export interface MessageOptions {
  /** The locale; the current one by default. */
  readonly locale?: Locale;
  /** \`default\` isolates placeholders with Unicode bidi controls. */
  readonly bidiIsolation?: "default" | "none";
}

/** A formatted part of a message, as \`.parts()\` returns it. \`M\` is its markup's names. */
export type Part<M extends string = string> =
  | { readonly type: "text"; readonly value: string }
  | {
      readonly type: "markup";
      readonly kind: "open" | "close" | "standalone";
      readonly name: M;
      readonly options: Readonly<Record<string, unknown>>;
      readonly id?: string;
    }
  | { readonly type: "fallback"; readonly source: string }
  | { readonly type: "bidiIsolation"; readonly value: "\\u2066" | "\\u2067" | "\\u2068" | "\\u2069" }
  | {
      readonly type: "string" | "number" | "datetime";
      readonly value: string;
      readonly parts: ReadonlyArray<{ readonly type: string; readonly value: string }>;
      readonly locale: string;
      readonly dir?: "ltr" | "rtl";
      readonly id?: string;
    };

/** A compiled message: call it for a string, or \`.parts()\` for rich text. */
export interface Message<P, M extends string = never> {
  (params: P, options?: MessageOptions): string;
  parts(params: P, options?: MessageOptions): Array<Part<M>>;
}`,
    ...(hasCustom(options)
      ? [
          `/** Defines a \`custom-<name>\` strategy for the client. */
export declare const defineCustomClientStrategy: (
  name: string,
  handler: { readonly getLocale: () => string | undefined; readonly setLocale?: (locale: Locale) => void },
) => void;

/** Defines a \`custom-<name>\` strategy for the server. */
export declare const defineCustomServerStrategy: (
  name: string,
  handler: { readonly getLocale: (request: Request) => string | undefined },
) => void;`,
        ]
      : []),
    ...(has(options, "url")
      ? [
          `/** The locale a URL names, if any. */
export declare const extractLocaleFromUrl: (url: string | URL) => Locale | undefined;

/** A URL in a locale, the current one by default. */
export declare const localizeUrl: (url: string | URL, options?: { readonly locale?: Locale }) => URL;

/** A URL without its locale. */
export declare const deLocalizeUrl: (url: string | URL) => URL;

/** An href in a locale; a relative one stays relative on the same origin. */
export declare const localizeHref: (href: string, options?: { readonly locale?: Locale }) => string;

/** An href without its locale. */
export declare const deLocalizeHref: (href: string) => string;

/** The URL in every locale, and \`x-default\`, for \`<link rel="alternate" hreflang>\`. */
export declare const alternates: (url: string | URL) => ReadonlyArray<{ readonly hreflang: Locale | "x-default"; readonly href: string }>;`,
        ]
      : []),
  ];
  return `${Arr.join(sections, "\n\n")}\n`;
};

/** Generated `server.js`: SSR middleware on the standard `Request` and `Response`. */
export const serverModule = (
  options: RuntimeOptions,
): string => `// Generated by effect-l10n. Do not edit.
import { baseLocale, extractLocaleFromRequest, getTimeZone, knownTimeZone, ${
  options.layout === "split" ? "loadLocale, " : ""
}localeDirection, overwriteGetLocale, overwriteGetTimeZone${has(options, "url") ? ", localizeUrl" : ""} } from "./runtime.js";

// The locale and time zone of the request in flight: an
// \`AsyncContext.Variable\` where the runtime has one, else
// \`AsyncLocalStorage\` from the global or Node's builtins, else they hold for
// synchronous code only.
const context = () => {
  const Variable = globalThis.AsyncContext?.Variable;
  if (typeof Variable === "function") {
    const variable = new Variable();
    return { run: (value, f) => variable.run(value, f), get: () => variable.get() };
  }
  const Storage =
    globalThis.AsyncLocalStorage ??
    globalThis.process?.getBuiltinModule?.("node:async_hooks")?.AsyncLocalStorage;
  if (typeof Storage === "function") {
    const storage = new Storage();
    return { run: (value, f) => storage.run(value, f), get: () => storage.getStore() };
  }
  let current;
  return {
    run: (value, f) => {
      const previous = current;
      current = value;
      try {
        return f();
      } finally {
        current = previous;
      }
    },
    get: () => current,
  };
};

let store;

const install = () => {
  if (store === undefined) {
    store = context();
    overwriteGetLocale(() => {
      const locale = store.get()?.locale;
      return locale === undefined ? baseLocale : locale;
    });
    overwriteGetTimeZone(() => store.get()?.timeZone);
  }
  return store;
};

/**
 * Resolves the request's locale and runs \`resolve\` with it as the current
 * locale, isolated from concurrent requests.${
   has(options, "url")
     ? " A GET whose URL isn't in that locale is\n * redirected to the URL that is, unless `redirect` is false."
     : ""
 }
 * \`timeZone\`, a zone or a function of the request that returns one, is the
 * request's; without it, or with one \`Intl\` doesn't know, the default is.
 */
export const middleware = async (request, resolve, options) => {
  const current = install();
  const locale = extractLocaleFromRequest(request);${
    has(options, "url")
      ? `
  if (request.method === "GET" && (options === undefined || options.redirect !== false)) {
    const localized = localizeUrl(request.url, { locale });
    if (localized.href !== new URL(request.url).href) return Response.redirect(localized.href, 307);
  }`
      : ""
  }
${options.layout === "split" ? "  await loadLocale(locale);\n" : ""}  const asked = options === undefined ? undefined : options.timeZone;
  const timeZone = knownTimeZone(typeof asked === "function" ? asked(request) : asked);
  return current.run({ locale, timeZone }, () =>
    resolve({ request, locale, dir: localeDirection(locale), timeZone: getTimeZone() }),
  );
};

/** Runs \`f\` with \`locale\` as the current locale, as the middleware does for a request. */
export const withLocale = (locale, f) => {
  const current = install();
  return current.run({ ...current.get(), locale }, f);
};

/** Runs \`f\` with \`timeZone\` as the time zone, as the middleware does for a request. */
export const withTimeZone = (timeZone, f) => {
  const current = install();
  return current.run({ ...current.get(), timeZone: knownTimeZone(timeZone) }, f);
};
`;

/** Generated `server.d.ts`. */
export const serverDeclarations = `// Generated by effect-l10n. Do not edit.
import type { Locale } from "./runtime.js";

/** Resolves the request's locale and runs \`resolve\` with it as the current locale. */
export declare const middleware: (
  request: Request,
  resolve: (
    args: {
      readonly request: Request;
      readonly locale: Locale;
      readonly dir: "ltr" | "rtl";
      /** The time zone dates and times are in; the host's if undefined. */
      readonly timeZone: string | undefined;
    },
  ) => Response | Promise<Response>,
  options?: {
    readonly redirect?: boolean;
    /** The request's time zone; without one that \`Intl\` knows, the default. */
    readonly timeZone?: string | ((request: Request) => string | undefined) | undefined;
  },
) => Promise<Response>;

/** Runs \`f\` with \`locale\` as the current locale. */
export declare const withLocale: <A>(locale: Locale, f: () => A) => A;

/** Runs \`f\` with \`timeZone\` as the time zone dates and times are in. */
export declare const withTimeZone: <A>(timeZone: string | undefined, f: () => A) => A;
`;
