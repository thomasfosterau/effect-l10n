---
"@thomasfosterau/effect-l10n": minor
"@thomasfosterau/effect-l10n-web": minor
---

The web target's `Part` type lists every type a placeholder's part can have: `l10n:list`, `l10n:relativeTime` and the project's own `functions` as well as `string`, `number` and `datetime`. An exhaustive `switch` on `part.type` now has to handle them. An adapter's `Part` has `type: string` for a placeholder, so tell its parts apart by `kind` and `source`.
