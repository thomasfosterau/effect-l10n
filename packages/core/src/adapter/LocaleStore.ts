/**
 * The reactive locale every adapter wraps in its framework's state: one
 * value, its subscribers, and the wiring to the generated runtime and to a
 * router.
 *
 * @since 0.1.0
 */
import type { Runtime } from "./Runtime";

/**
 * A locale that notifies on change. `subscribe` follows the Svelte store
 * contract: it calls the listener at once with the current locale, then on
 * every change, and returns a function that stops it.
 *
 * @since 0.1.0
 * @category models
 */
export interface LocaleStore<L extends string> {
  readonly get: () => L;
  readonly subscribe: (listener: (locale: L) => void) => () => void;
  /**
   * Changes the locale: through `navigate` when the runtime has the `url`
   * strategy and the store has a router, otherwise through the runtime's
   * `setLocale` without a reload.
   */
  readonly set: (locale: L) => void;
  /** Takes the locale from a URL the router has navigated to. */
  readonly syncUrl: (href: string) => void;
  /**
   * In a browser, makes the runtime read this store's locale and follow its
   * `setLocale` calls, so messages called directly agree with what renders.
   * Returns a function that stops following them. Does nothing on a server,
   * where one store serves one request.
   */
  readonly install: () => () => void;
}

/**
 * @since 0.1.0
 * @category models
 */
export interface Options<L extends string> {
  /** The first locale: the one the server rendered, or the runtime's by default. */
  readonly initial?: L | undefined;
  /** Client-side navigation, for the `url` strategy: a router's `push`. */
  readonly navigate?: ((href: string) => void) | undefined;
  /** The current URL; the page's path, query and hash by default. */
  readonly href?: (() => string) | undefined;
}

// The browser globals it reads, typed here rather than through the DOM library.
declare const location:
  | { readonly pathname: string; readonly search: string; readonly hash: string }
  | undefined;
declare const window: object | undefined;

// Relative, so `localizeHref` keeps it relative for the router.
const currentHref = (): string =>
  typeof location === "undefined" ? "/" : location.pathname + location.search + location.hash;

/**
 * @since 0.1.0
 * @category constructors
 */
export const make = <L extends string>(
  runtime: Runtime<L>,
  options: Options<L> = {},
): LocaleStore<L> => {
  let locale = options.initial ?? runtime.getLocale();
  const listeners = new Set<(locale: L) => void>();
  const href = options.href ?? currentHref;
  const publish = (next: L): void => {
    if (next === locale) return;
    locale = next;
    for (const listener of listeners) listener(next);
  };
  const store: LocaleStore<L> = {
    get: () => locale,
    subscribe: (listener) => {
      listeners.add(listener);
      listener(locale);
      return () => {
        listeners.delete(listener);
      };
    },
    set: (next) => {
      if (next === locale) return;
      if (options.navigate !== undefined && runtime.localizeHref !== undefined) {
        // The router's navigation reports back through `syncUrl`.
        options.navigate(runtime.localizeHref(href(), { locale: next }));
        return;
      }
      runtime.setLocale(next, { reload: false });
      publish(next);
    },
    syncUrl: (url) => {
      const next = runtime.extractLocaleFromUrl?.(url);
      if (next === undefined || next === locale) return;
      // Persists it in the other strategies; the URL already names it.
      runtime.setLocale(next, { reload: false });
      publish(next);
    },
    install: () => {
      if (typeof window === "undefined") return () => {};
      runtime.overwriteGetLocale(() => locale);
      return runtime.onLocaleChange(publish);
    },
  };
  return store;
};
