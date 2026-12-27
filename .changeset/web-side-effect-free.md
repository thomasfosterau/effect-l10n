---
"@thomasfosterau/effect-l10n-web": minor
---

The web target's output has a `package.json` that marks it as ES modules with no side effects, so a bundler puts each message in the chunks of the pages that import it instead of one shared chunk. The `split` layout is marked as ES modules only.
