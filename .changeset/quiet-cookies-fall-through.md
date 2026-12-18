---
"@thomasfosterau/effect-l10n-web": patch
---

Treat a malformed locale cookie as absent instead of letting `decodeURIComponent` throw `URIError`.
