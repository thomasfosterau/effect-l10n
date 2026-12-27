/**
 * A stand-in for the generated web runtime, for the framework adapters'
 * tests: the locale in a variable, the listeners the real one keeps, prefix
 * URLs (`/de/...`) with the `url` strategy, a `server.js` and two messages.
 * Plain JavaScript, as the adapters are.
 *
 * @since 0.1.0
 */

/**
 * @since 0.1.0
 */
export type Locale = "en" | "de";

/**
 * @since 0.1.0
 */
export interface Runtime {
  readonly locales: ReadonlyArray<Locale>;
  readonly baseLocale: Locale;
  readonly isLocale: (value: unknown) => value is Locale;
  readonly getLocale: () => Locale;
  readonly localeDirection: (locale?: Locale) => "ltr" | "rtl";
  readonly setLocale: (locale: Locale, options?: { readonly reload?: boolean }) => void;
  readonly overwriteGetLocale: (fn: () => Locale) => () => void;
  readonly overwriteSetLocale: (fn: (locale: Locale) => void) => () => void;
  readonly onLocaleChange: (listener: (locale: Locale) => void) => () => void;
  readonly extractLocaleFromUrl?: (url: string) => Locale | undefined;
  readonly localizeHref?: (href: string, options?: { readonly locale?: Locale }) => string;
  readonly deLocalizeUrl?: (url: string) => URL;
  readonly loadLocale?: (locale: Locale) => Promise<void>;
}

/**
 * @since 0.1.0
 */
export interface Server {
  readonly middleware: (
    request: Request,
    resolve: (args: {
      readonly request: Request;
      readonly locale: Locale;
      readonly dir: "ltr" | "rtl";
    }) => Response | Promise<Response>,
    options?: { readonly redirect?: boolean },
  ) => Promise<Response>;
}

const isLocale = (value: unknown): value is Locale => value === "en" || value === "de";

const split = (url: string): [Locale, string] => {
  const { pathname } = new URL(url, "https://example.com/");
  return pathname === "/de" || pathname.startsWith("/de/")
    ? ["de", pathname.slice(3) || "/"]
    : ["en", pathname];
};

/**
 * A runtime, with the `url` helpers when `url` is true, `loadLocale` when
 * given one (as the split layout has), the calls its `setLocale` got, and
 * each locale's direction from `directions` (`ltr` where it doesn't list one).
 *
 * @since 0.1.0
 */
export const fake = (
  options: {
    readonly url?: boolean;
    readonly loadLocale?: (locale: Locale) => Promise<void>;
    readonly directions?: Partial<Record<Locale, "ltr" | "rtl">>;
  } = {},
) => {
  let current: Locale = "en";
  let getter = (): Locale => current;
  let setter = (locale: Locale): void => {
    current = locale;
  };
  const listeners = new Set<(locale: Locale) => void>();
  const calls: Array<{ readonly locale: Locale; readonly reload: boolean | undefined }> = [];
  const getLocale = () => getter();
  const base: Runtime = {
    locales: ["en", "de"],
    baseLocale: "en",
    isLocale,
    getLocale,
    localeDirection: (locale) => options.directions?.[locale ?? getLocale()] ?? "ltr",
    setLocale: (locale, opts) => {
      calls.push({ locale, reload: opts?.reload });
      const previous = getLocale();
      setter(locale);
      if (locale !== previous) for (const listener of listeners) listener(locale);
    },
    overwriteGetLocale: (fn) => {
      const previous = getter;
      getter = fn;
      return () => {
        getter = previous;
      };
    },
    overwriteSetLocale: (fn) => {
      const previous = setter;
      setter = fn;
      return () => {
        setter = previous;
      };
    },
    onLocaleChange: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const url = {
    extractLocaleFromUrl: (href: string) => split(href)[0],
    localizeHref: (href: string, opts?: { readonly locale?: Locale }) => {
      const path = split(href)[1];
      return (opts?.locale ?? getLocale()) === "de" ? `/de${path}` : path;
    },
    deLocalizeUrl: (href: string) => {
      const next = new URL(href, "https://example.com/");
      next.pathname = split(href)[1];
      return next;
    },
  };
  const plain: Runtime = options.url === true ? { ...base, ...url } : base;
  const { loadLocale } = options;
  const runtime: Runtime = loadLocale === undefined ? plain : { ...plain, loadLocale };
  return { runtime, calls, set: (locale: Locale) => (current = locale) };
};

/**
 * A `server.js` that reads the locale from the path and redirects `/en/...`,
 * passing each locale's direction from `directions` (`ltr` where it doesn't
 * list one).
 *
 * @since 0.1.0
 */
export const server = (
  options: { readonly directions?: Partial<Record<Locale, "ltr" | "rtl">> } = {},
): Server => ({
  middleware: async (request, resolve, opts) => {
    const { pathname } = new URL(request.url);
    if (opts?.redirect !== false && pathname.startsWith("/en/"))
      return Response.redirect(new URL(pathname.slice(3), request.url).href, 307);
    const locale = split(request.url)[0];
    return resolve({ request, locale, dir: options.directions?.[locale] ?? "ltr" });
  },
});

/**
 * A message with `{#b}` markup, in each locale.
 *
 * @since 0.1.0
 */
export const welcome = {
  parts: (params: { readonly name: string }, options?: { readonly locale?: Locale }) => [
    { type: "text" as const, value: options?.locale === "de" ? "Hallo " : "Hello " },
    { type: "markup" as const, kind: "open" as const, name: "b" as const, options: {} },
    { type: "text" as const, value: params.name },
    { type: "markup" as const, kind: "close" as const, name: "b" as const, options: {} },
  ],
};

/**
 * A message without markup.
 *
 * @since 0.1.0
 */
export const plain = {
  parts: (_: Readonly<Record<string, never>>, options?: { readonly locale?: Locale }) => [
    { type: "text" as const, value: options?.locale === "de" ? "Tschüss" : "Bye" },
  ],
};
