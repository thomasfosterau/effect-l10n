---
"@thomasfosterau/effect-l10n": minor
"@thomasfosterau/effect-l10n-svelte": minor
"@thomasfosterau/effect-l10n-web": minor
---

Helpers for testing components that use messages. `inLocale`, in `@thomasfosterau/effect-l10n-svelte/Testing`, renders a component in a locale without a root layout, a cookie or a URL. `withLocale`, `overwriteLocale` and `withoutIsolates` in `@thomasfosterau/effect-l10n/adapter/Testing` work with any framework. The generated runtime's `overwriteGetLocale` and `overwriteSetLocale` now return a function that puts back what they replaced.
