---
"@thomasfosterau/effect-l10n": minor
---

Add `Lowering.formatLocale`, the locale a message's text formats in: its own when it fell back to another language or script, otherwise the requested one. `Testing.compare` follows it for a case in a locale its message has no text in, so a target's tests can cover untranslated messages.
