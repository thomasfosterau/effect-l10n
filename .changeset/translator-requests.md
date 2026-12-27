---
"@thomasfosterau/effect-l10n": minor
---

`effect-l10n translate` replaces a stale draft in the file it is in, rather than writing a second one to `<locale>.json` that the first overrode. It saves each draft as it arrives, so a run that is stopped keeps what it has, and takes `--concurrency`. `Translator.fillStream` is the same for code. A stale translation in a TypeScript module is no longer sent to the translator, since a draft can't replace it.

A translator's request also carries the message's `screenshots` and `tags`, the plural categories the target language needs (`plurals`), the stale translation being replaced (`previous`), and the config's new `instructions`.

`Translation.make` and `Translation.partial` reject a locale that isn't shaped like a BCP 47 tag, such as `"de_CH"`, as a type error.
