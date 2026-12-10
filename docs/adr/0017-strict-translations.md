# 0017. Typed translations, and missing ones fail the build

- **Status:** Accepted
- **Date:** 2026-12-10

## Context

A goal of the library is that a missing translation can't ship unnoticed. Messages were typed end to end, but translations weren't: they lived in JSON, the TypeScript route (`Translation.forLocale`) took any record of strings and nothing loaded it, and `missing-translation` was a warning, so `compile` exited 0 and the web output fell back to the source text. `severities` took any string as a key, so a typo silently did nothing.

Options considered for completeness: a `strict: true` flag that `init` writes, which leaves existing and hand-written configs lax; a per-locale list of complete locales, which duplicates what `variants` and `layers` already say; and making the finding an error wherever a locale is expected to be complete.

## Decision

- `Translation.make(catalog, locale, messages)` types a locale's translations by the catalog: every ID that isn't `doNotTranslate` is required, an unknown key is a type error, and a translation may read only its source's variables. A translation is MF2 text, an `Mf` fragment, or a function that receives the source's parameters as `Mf` variables ([ADR 0016](0016-message-builder.md)). `Translation.partial` is the same with every key optional, for variants and layers. `Message.make` and `Message.annotate` carry an explicit `id` and `doNotTranslate: true` in the message's type, so the IDs match `Catalog.entries`.
- The project loader reads every `.ts` module in `translations.dir` beside the JSON files, and takes each export that is a translation file.
- `missing-translation` is an error by default. Partial locales never report it ([ADR 0015](0015-regional-variants.md)), so only locales that should be complete fail. A project lowers it with `severities`.
- `severities` keys are the `Diagnostic.Code` literals, checked by `defineConfig` and by the config decoder.

## Consequences

- A project with untranslated messages fails `compile` and `validate` until it translates them or sets `"missing-translation": "warning"`; a freshly `init`ed project, whose translation files are empty, does so straight away.
- TypeScript translations are checked in the editor; JSON translations are still checked only at build time.
- A message whose `id` or `doNotTranslate` is set by code the types can't follow counts by its export path and as translatable: the type is stricter than the loader, never looser.
- `Translation.forLocale` is gone; `make` and `partial` replace it.
