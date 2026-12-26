---
"@thomasfosterau/effect-l10n": minor
---

`effect-l10n watch` runs each build in a process of its own, so it sees an edit to any module: one a catalog or translation imports, such as the catalog a typed translation reads, and the config with what it imports. Memory no longer grows with each save. The `Compiler` service has `changes`, the stream `watch` builds on.
