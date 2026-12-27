---
"@thomasfosterau/effect-l10n": minor
"@thomasfosterau/effect-l10n-web": minor
"@thomasfosterau/effect-l10n-svelte": minor
---

The config takes `timeZone`, the zone of dates and times whose placeholder doesn't name one, so a server and a browser render the same text. On the web it can also be set per request, with `middleware(request, resolve, { timeZone })` or `withTimeZone`, and per page, with `setTimeZone`. The reference formatter takes a `timeZone` too, and now reads a literal without an offset as UTC under `timeZone=input`, as the web target does. Without any of these, output is unchanged.
