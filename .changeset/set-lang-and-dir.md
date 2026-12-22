---
"@thomasfosterau/effect-l10n": minor
"@thomasfosterau/effect-l10n-web": minor
"@thomasfosterau/effect-l10n-svelte": minor
---

The web runtime exports `localeDirection`, and its middleware passes `dir`. The Svelte adapter fills `%effect-l10n.dir%` in `app.html`, and keeps `lang` and `dir` on `<html>` in step with the locale. Pass `document: false` to `provide` to turn that off.
