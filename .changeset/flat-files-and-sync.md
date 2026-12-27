---
"@thomasfosterau/effect-l10n": minor
---

Three commands for keeping translations up to date:

- `effect-l10n export 'flat/{locale}.json'` writes each locale's texts as flat key/value JSON for translation tools, and `effect-l10n import` reads them back. It changes only the translations whose text changed, and records which source text they were made from.
- `effect-l10n sync` records the source and context hashes a translation file lacks, so that later changes show the translation as stale. `--prune` deletes translations whose message is gone.

`Translator.sync` and `Translator.remove` do the same from code. `Translator.save` no longer writes a state for a translation whose file has none.
