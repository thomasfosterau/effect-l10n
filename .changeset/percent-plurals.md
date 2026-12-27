---
"@thomasfosterau/effect-l10n": patch
---

A `:percent` selector has a plural kind in a message's plan (`kind: "plural"`), as `:number` does, so targets match its plural categories. `validate` now checks its categories too: `missing-plural-category` and `unreachable-variant` can appear for `:percent`, and `unreachable-variant` for `:offset`.
