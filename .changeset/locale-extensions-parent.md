---
"@thomasfosterau/effect-l10n": patch
---

`Locale.fallbackChain` and `Locale.parentOf` no longer throw for a locale with extensions: its parent is the locale without them.
