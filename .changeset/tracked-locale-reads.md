---
"@thomasfosterau/effect-l10n-svelte": minor
"@thomasfosterau/effect-l10n": minor
---

Messages and URL helpers called in a Svelte template, such as `{m.title()}` and `localizeHref("/about")`, now update when the locale changes, with no `locale` option. `LocaleStore.install` accepts the getter the runtime reads, so other adapters can do the same.

With `layout: "split"`, changing the locale through the adapter waits for `loadLocale` and keeps the current locale on screen until then. `LocaleStore` has a `loading` store, and `onLoadError` handles a load that fails.
