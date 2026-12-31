---
"@thomasfosterau/effect-l10n": minor
---

`export` and `import` can use other file formats than flat JSON. The config's new `exchange` lists them, and the extension of the files' path chooses one. A format carries each message's source, notes for the translator and the translation's state, and has a place for every plural category of the target language. The new `Exchange` module defines what a format is. XLIFF 2 is in `@thomasfosterau/effect-l10n-interchange`, which isn't published yet.
