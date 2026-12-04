// The adapter over a stand-in runtime, swapped per test.
import { fake } from "@thomasfosterau/effect-l10n-testing/AdapterRuntime";
import * as SvelteL10n from "../SvelteL10n.svelte.js";

export let runtime = fake().runtime;
export let l10n = SvelteL10n.make(runtime);

export const reset = (options: { readonly url?: boolean } = {}) => {
  const next = fake(options);
  runtime = next.runtime;
  l10n = SvelteL10n.make(runtime);
  return next;
};
