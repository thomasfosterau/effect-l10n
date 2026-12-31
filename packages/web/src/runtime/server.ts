import { baseLocale, type Locale, prepare } from "./generated";
import { extractLocaleFromRequest, localeDirection, overwriteGetLocale } from "./locale";
import { redirectTo } from "./redirect";
import { getTimeZone, knownTimeZone, overwriteGetTimeZone } from "./timeZone";

/** What a request is formatted in. */
type Current = { readonly locale?: Locale | undefined; readonly timeZone?: string | undefined };

type Context = {
  readonly run: <A>(value: Current, f: () => A) => A;
  readonly get: () => Current | undefined;
};

/** The hosts' two ways to keep a value across `await`. */
type Host = {
  readonly AsyncContext?: { readonly Variable?: new () => Context };
  readonly AsyncLocalStorage?: Storage;
  readonly process?: {
    readonly getBuiltinModule?: (
      id: string,
    ) => { readonly AsyncLocalStorage?: Storage } | undefined;
  };
};
type Storage = new () => {
  readonly run: Context["run"];
  readonly getStore: Context["get"];
};

// The locale and time zone of the request in flight: an
// `AsyncContext.Variable` where the runtime has one, else
// `AsyncLocalStorage` from the global or Node's builtins, else they hold for
// synchronous code only.
const context = (): Context => {
  const host = globalThis as Host;
  const Variable = host.AsyncContext?.Variable;
  if (typeof Variable === "function") {
    const variable = new Variable();
    return { run: (value, transform) => variable.run(value, transform), get: () => variable.get() };
  }
  const Storage =
    host.AsyncLocalStorage ??
    host.process?.getBuiltinModule?.("node:async_hooks")?.AsyncLocalStorage;
  if (typeof Storage === "function") {
    const storage = new Storage();
    return {
      run: (value, transform) => storage.run(value, transform),
      get: () => storage.getStore(),
    };
  }
  let current: Current | undefined;
  return {
    run: (value, transform) => {
      const previous = current;
      current = value;
      try {
        return transform();
      } finally {
        current = previous;
      }
    },
    get: () => current,
  };
};

let store: Context | undefined;

const install = (): Context => {
  if (store !== undefined) return store;
  const made = context();
  store = made;
  overwriteGetLocale(() => made.get()?.locale ?? baseLocale);
  overwriteGetTimeZone(() => made.get()?.timeZone);
  return made;
};

/**
 * Resolves the request's locale and runs `resolve` with it as the current
 * locale, isolated from concurrent requests. With the `url` strategy, a GET
 * whose URL isn't in that locale is redirected to the URL that is, unless
 * `redirect` is false.
 */
export const middleware = async (
  request: Request,
  resolve: (args: {
    readonly request: Request;
    readonly locale: Locale;
    readonly dir: "ltr" | "rtl";
    /** The time zone dates and times are in; the host's if undefined. */
    readonly timeZone: string | undefined;
  }) => Response | Promise<Response>,
  options?: {
    readonly redirect?: boolean;
    /** The request's time zone; without one that `Intl` knows, the default. */
    readonly timeZone?: string | ((request: Request) => string | undefined) | undefined;
  },
): Promise<Response> => {
  const current = install();
  const locale = extractLocaleFromRequest(request);
  const redirect = options?.redirect === false ? undefined : redirectTo(request, locale);
  if (redirect !== undefined) return redirect;
  await prepare(locale);
  const asked = options?.timeZone;
  const timeZone = knownTimeZone(typeof asked === "function" ? asked(request) : asked);
  return current.run({ locale, timeZone }, () =>
    resolve({ request, locale, dir: localeDirection(locale), timeZone: getTimeZone() }),
  );
};

/** Runs `transform` with `locale` as the current locale, as the middleware does for a request. */
export const withLocale = <A>(locale: Locale, transform: () => A): A => {
  const current = install();
  return current.run({ ...current.get(), locale }, transform);
};

/** Runs `transform` with `timeZone` as the time zone dates and times are in, as the middleware does for a request. */
export const withTimeZone = <A>(timeZone: string | undefined, transform: () => A): A => {
  const current = install();
  return current.run({ ...current.get(), timeZone: knownTimeZone(timeZone) }, transform);
};
