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
   * `setLocale` without a reload. With `layout: "split"` the change waits for
   * the runtime's `loadLocale`; the last change asked for wins.
   */
  readonly set: (locale: L) => void;
  /** Takes the locale from a URL the router has navigated to, once it is loaded. */
  readonly syncUrl: (href: string) => void;
  /**
   * The locale being loaded, or `undefined` when none is, under the same
   * contract as `subscribe`. Only `layout: "split"` loads locales.
   */
  readonly loading: {
    readonly get: () => L | undefined;
    readonly subscribe: (listener: (locale: L | undefined) => void) => () => void;
  };
  /**
   * In a browser, makes the runtime read this store's locale and follow its
   * `setLocale` calls, so messages called directly agree with what renders.
   * Returns a function that stops following them. Does nothing on a server,
   * where one store serves one request.
   *
   * `getLocale` replaces the store's own `get` as what the runtime reads: a
   * framework passes a getter whose reads it tracks, so that a message called
   * in a template follows the locale.
   */
  readonly install: (getLocale?: () => L) => () => void;
}

/**
 * A locale the runtime couldn't load, and what its `loadLocale` failed with.
 *
 * @since 0.3.0
 * @category models
 */
export interface LoadFailure<L extends string> {
  readonly locale: L;
  readonly cause: unknown;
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
  /**
   * Called when a locale fails to load, which leaves the current locale as it
   * is. Without it the failure is an unhandled rejection.
   */
  readonly onLoadError?: ((failure: LoadFailure<L>) => void) | undefined;
}

// The browser globals it reads, typed here rather than through the DOM library.
declare const location:
  | { readonly pathname: string; readonly search: string; readonly hash: string }
  | undefined;
declare const window: object | undefined;

// Relative, so `localizeHref` keeps it relative for the router.
const currentHref = (): string =>
  typeof location === "undefined" ? "/" : location.pathname + location.search + location.hash;

/** A value and its subscribers. */
const observable = <A>(initial: A) => {
  let value = initial;
  const listeners = new Set<(value: A) => void>();
  return {
    get: () => value,
    set: (next: A): void => {
      if (next === value) return;
      value = next;
      for (const listener of listeners) listener(next);
    },
    subscribe: (listener: (value: A) => void) => {
      listeners.add(listener);
      listener(value);
      return () => {
        listeners.delete(listener);
      };
    },
  };
};

/**
 * @since 0.1.0
 * @category constructors
 */
export const make = <L extends string>(
  runtime: Runtime<L>,
  options: Options<L> = {},
): LocaleStore<L> => {
  const current = observable<L>(options.initial ?? runtime.getLocale());
  const loading = observable<L | undefined>(undefined);
  const href = options.href ?? currentHref;
  // The loaded locale the runtime is being told of, whose notice needs no load.
  let applying: L | undefined;
  const apply = (next: L): void => {
    applying = next;
    runtime.setLocale(next, { reload: false });
    applying = undefined;
    current.set(next);
  };
  const load = async (next: L, wait: Promise<void>, commit: (next: L) => void): Promise<void> => {
    loading.set(next);
    const [result] = await Promise.allSettled([wait]);
    // Another change was asked for since.
    if (loading.get() !== next) return;
    loading.set(undefined);
    if (result.status === "fulfilled") {
      commit(next);
      return;
    }
    if (options.onLoadError === undefined) throw result.reason;
    options.onLoadError({ locale: next, cause: result.reason });
  };
  /** Moves to `next` through `commit`, once its messages are loaded. */
  const change = (next: L, commit: (next: L) => void): void => {
    if (next === current.get()) {
      // Abandons a change still loading.
      loading.set(undefined);
      return;
    }
    if (runtime.loadLocale === undefined) {
      commit(next);
      return;
    }
    if (next !== loading.get()) void load(next, runtime.loadLocale(next), commit);
  };
  return {
    get: current.get,
    subscribe: current.subscribe,
    loading: { get: loading.get, subscribe: loading.subscribe },
    set: (next) => {
      if (
        next !== current.get() &&
        options.navigate !== undefined &&
        runtime.localizeHref !== undefined
      ) {
        // The router's navigation reports back through `syncUrl`.
        options.navigate(runtime.localizeHref(href(), { locale: next }));
        return;
      }
      change(next, apply);
    },
    syncUrl: (url) => {
      const next = runtime.extractLocaleFromUrl?.(url);
      // Applying it persists it in the other strategies; the URL already names it.
      if (next !== undefined) change(next, apply);
    },
    install: (getLocale = current.get) => {
      if (typeof window === "undefined") return () => {};
      runtime.overwriteGetLocale(getLocale);
      return runtime.onLocaleChange((next) => {
        if (next === applying) current.set(next);
        else change(next, current.set);
      });
    },
  };
};
