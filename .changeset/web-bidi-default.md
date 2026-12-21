---
"@thomasfosterau/effect-l10n-web": patch
---

The web target takes a `bidiIsolation` option, `default` or `none`: what a message call that doesn't pass `bidiIsolation` gets. `none` leaves placeholders without Unicode isolates, for an app whose locales and parameters are all left to right; a call's own option still wins. The default is unchanged, and so is its output.
