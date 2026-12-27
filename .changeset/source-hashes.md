---
"@thomasfosterau/effect-l10n": minor
---

A translation goes stale when its message changes, not when only its spacing or quoting does, and also when the message's `context` changes. `sourceHash` is now made from the parsed message, in a versioned format; `contextHash` is new. `stale-translation` has `changed`, which says whether the text, the context or both did.

Hashes in existing files still work, and are updated as their translations are saved. 0.2.0 reads the new hashes as stale, so upgrade everyone who works on a project's translation files together.
