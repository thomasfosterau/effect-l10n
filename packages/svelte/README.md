# @thomasfosterau/effect-l10n-svelte

The effect-l10n Svelte adapter, over the runtime the [web target](../../docs/web.md) generates: a locale store whose `$locale` re-renders on `setLocale`, a `<Message>` component that renders `.parts()` with a snippet per markup name, router integration for the `url` strategy, and SvelteKit `handle` and `reroute` hooks (`./SvelteKit`). Private until its first release.

See [the adapters guide](../../docs/adapters.md#svelte-and-sveltekit); what it shares with any adapter is in `@thomasfosterau/effect-l10n/adapter` and [`examples/sveltekit`](../../examples/sveltekit).
