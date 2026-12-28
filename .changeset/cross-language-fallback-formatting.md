---
"@thomasfosterau/effect-l10n-web": patch
---

Text inherited from another language or script now formats in that text's locale on the web — plurals, numbers, dates and direction — in the inline, split and per-locale layouts. English text served in `fr` selects English plurals, and in `ar` it runs left to right. Regional inheritance is unchanged: `en-AU` text inherited from `en-001` still formats as Australian, and a translation identical to its source still formats in its own locale.
