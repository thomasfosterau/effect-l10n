---
"@thomasfosterau/effect-l10n": minor
"@thomasfosterau/effect-l10n-web": minor
---

`:l10n:list` puts each item that runs the other way from the locale in a bidi isolate, so that Latin names in an Arabic list, or Arabic names in an English one, display in the locale's order. **The formatted string changes for those lists**: it has invisible isolate characters around such items, and a right-to-left mark at the start in a right-to-left locale. A list whose items all run the locale's way is unchanged, as is every list formatted with `bidiIsolation: "none"`. In `.parts()`, a list's own parts include them, as type `bidiIsolation`. A function's `FunctionContext` has a new `bidiIsolation` field that says which was asked for.
