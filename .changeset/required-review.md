---
"@thomasfosterau/effect-l10n": minor
---

A project can require a person's review before a translation ships. Set `requiresReview: true` in the config, or on one message with `Message.make`; a translation that is `new`, `stale` or has no recorded state is then an `unreviewed-translation` error. `effect-l10n review --by <name>` records a review for a message, a locale or a file, as `Translator.review` does from code.
