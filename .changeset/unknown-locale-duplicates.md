---
"@thomasfosterau/effect-l10n": minor
---

Translations for a locale the config doesn't list are an `unknown-locale` error, and a second translation of a message is a `duplicate-translation` warning. Findings about a message translated twice name the file that is used. A project with a stray locale file now fails `validate` until the file is removed or the finding's severity is lowered.
