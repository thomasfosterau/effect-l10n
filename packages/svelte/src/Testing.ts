/**
 * Renders components in a locale of a test's own.
 *
 * @since 0.3.0
 */
import type { TestRuntime } from "@thomasfosterau/effect-l10n/adapter/Testing";
import type { Component } from "svelte";
import TestProvider from "./TestProvider.svelte";

/**
 * A component as it renders in `locale`, without the root layout that calls
 * `provide`. Mounting it writes no cookie or URL, `setLocale` changes the
 * locale without a reload, and unmounting it restores the runtime's own.
 *
 * @example
 * ```ts
 * render(inLocale(runtime, "de", Page), { data });
 * ```
 *
 * @since 0.3.0
 * @category constructors
 */
export const inLocale =
  <L extends string, P extends Record<string, any>>(
    runtime: TestRuntime<L>,
    locale: NoInfer<L>,
    component: Component<P>,
  ): Component<P> =>
  (internals, props) =>
    TestProvider(internals, { runtime, locale, component, props });
