---
"@thomasfosterau/effect-l10n-apple": patch
---

Text from another language or script now formats in its own locale on Apple targets: the generated accessor picks such a text's plural form by the text's plural rules instead of letting Foundation pick by the app's language, and formats its numbers, dates and direction as that locale does. English text served in `fr` selects English plurals, and in `ar` it runs left to right. Regional inheritance is unchanged: `en-AU` text inherited from `en-001` still formats as Australian, and a translation identical to its source still formats in its own locale.
