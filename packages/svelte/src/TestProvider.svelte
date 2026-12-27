<!-- What `Testing.inLocale` renders: a component under a locale store of its own. -->
<script lang="ts" generics="L extends string, P extends Record<string, any>">
  import * as LocaleStore from "@thomasfosterau/effect-l10n/adapter/LocaleStore";
  import { overwriteLocale } from "@thomasfosterau/effect-l10n/adapter/Testing";
  import type { TestRuntime } from "@thomasfosterau/effect-l10n/adapter/Testing";
  import { onDestroy, setContext, untrack } from "svelte";
  import type { Component } from "svelte";
  import { key } from "./context.js";

  let {
    runtime,
    locale,
    component: Tested,
    props,
  }: {
    readonly runtime: TestRuntime<L>;
    readonly locale: NoInfer<L>;
    readonly component: Component<P>;
    readonly props: NoInfer<P>;
  } = $props();

  // The runtime reads this copy, whose reads Svelte tracks.
  let current = $state.raw(untrack(() => locale));
  untrack(() => {
    const restore = overwriteLocale(runtime, locale);
    const store = LocaleStore.make(runtime, { initial: locale });
    const unsubscribe = store.subscribe((next) => (current = next));
    const uninstall = store.install(() => current);
    setContext(key, store);
    let isActive = true;
    const stop = () => {
      if (!isActive) return;
      isActive = false;
      uninstall();
      unsubscribe();
      restore();
    };
    // `onDestroy` runs on a server, and in a browser only once the component's
    // effects have run; a pre-effect's teardown covers an earlier unmount.
    onDestroy(stop);
    $effect.pre(() => stop);
  });
</script>

<Tested {...props} />
