/**
 * Locale state for Svelte: a store per app (per request on a server) in
 * component context, whose `$locale` re-renders on `setLocale`.
 *
 * @since 0.0.0
 */
import * as LocaleStore from "@thomasfosterau/effect-l10n/adapter/LocaleStore";
import type { Runtime } from "@thomasfosterau/effect-l10n/adapter/Runtime";
import { onMount, setContext, untrack } from "svelte";
import { current, key } from "./context.js";

/**
 * @since 0.0.0
 * @category models
 */
export interface ProvideOptions<L extends string> {
  /** The locale the server rendered in; the runtime's by default. */
  readonly initial?: L | undefined;
  /** The router's navigation (SvelteKit's `goto`), for the `url` strategy. */
  readonly navigate?: ((href: string) => void) | undefined;
  /** The router's current URL (`() => page.url.href`); the locale follows it. */
  readonly url?: (() => string) | undefined;
  /** Whether to keep `<html>`'s `lang` and `dir` in step with the locale while the component is mounted; true by default. An app embedded in a page it doesn't own sets it to false. */
  readonly document?: boolean | undefined;
  /** Called when a locale of the split layout fails to load; without it the failure is an unhandled rejection. */
  readonly onLoadError?: ((failure: LocaleStore.LoadFailure<L>) => void) | undefined;
}

/**
 * @since 0.0.0
 * @category models
 */
export interface SvelteL10n<L extends string> {
  /**
   * Creates the locale store for the components below the caller, which
   * is usually the root layout. Call it while the component initialises.
   * In a browser the runtime then reads the store's locale, so a message or
   * URL helper called in a template updates when it changes.
   */
  readonly provide: (options?: ProvideOptions<L>) => LocaleStore.LocaleStore<L>;
  /** The store `provide` created: `$locale` reads it, `locale.set(…)` changes it. */
  readonly useLocale: () => LocaleStore.LocaleStore<L>;
}

/**
 * Binds the adapter to the generated runtime.
 *
 * @example
 * ```ts
 * import * as runtime from "./generated/l10n/web/runtime.js";
 * export const { provide, useLocale } = SvelteL10n.make(runtime);
 * ```
 *
 * @since 0.0.0
 * @category constructors
 */
export const make = <L extends string>(runtime: Runtime<L>): SvelteL10n<L> => ({
  provide: (options = {}) => {
    const store = LocaleStore.make(runtime, {
      initial: options.initial,
      navigate: options.navigate,
      onLoadError: options.onLoadError,
    });
    setContext(key, store);
    // Svelte tracks reads of state, not of the store, so the runtime reads
    // this copy. Installed before the children render, which read it first.
    let tracked = $state.raw(store.get());
    $effect.pre(() => store.subscribe((next) => (tracked = next)));
    $effect.pre(() => untrack(() => store.install(() => tracked)));
    if (options.document !== false)
      onMount(() =>
        store.subscribe((locale) => {
          document.documentElement.lang = locale;
          document.documentElement.dir = runtime.localeDirection(locale);
        }),
      );
    $effect(() => {
      const href = options.url?.();
      // Untracked: only a new URL moves the locale, not a new locale.
      if (href !== undefined) untrack(() => store.syncUrl(href));
    });
    return store;
  },
  useLocale: () => current<L>(),
});
