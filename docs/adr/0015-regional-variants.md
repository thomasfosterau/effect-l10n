# 0015. Regional variants: partial locales over translation layers

- **Status:** Accepted
- **Date:** 2026-12-10

## Context

A project wants a generic set of translations (`en`) and regional variants (`en-AU`, `en-GB`, `en-US`) that change only what differs, shipping as few extra bytes as possible. Run-time fallback already gives `en-AU` → `en-001` → `en`, but the workflow around it fought the author: every message a variant inherits was a `missing-translation` finding, text shared by several variants (`colour`) had to live in a locale that was then served, and an override wasn't flagged when the text it was derived from changed, only when the source did.

Options considered: objects in `locales` (`{ locale: "en-AU", extends: "en-001" }`), which would change `LocaleOf` and every consumer of `locales`; per-locale severities (`{ "missing-translation": { "en-AU": "off" } }`), which silence the finding but not the staleness gap; and declaring the inheritance once, beside `locales`.

## Decision

- **`variants`** in the config maps a regional variant to its parent: `{ "en-AU": "en-001", "en-GB": "en-001" }`. A variant's fallback chain is itself, then its parent's chain, then the source locale. A variant and its parent are each one of `locales` or `layers`; a variant isn't the source and has no `fallbacks` entry, and parents don't form a cycle.
- **`layers`** lists locales that hold translations but aren't served, such as `en-001`. A layer takes part in fallback chains and validation; `Project.locales` stays the served locales, so no target emits a layer, and `Project.fallbacks` is keyed by served locale, with layers inside the chains.
- Variants and layers are **partial**: they hold only what differs. A partial locale is never missing a translation. For any other locale, `missing-translation` fires only when its whole chain, the source excepted, has nothing.
- A partial locale's translation is **made from** the text its chain would otherwise give (its parent's, or the source message). Its `sourceHash` records that text's hash, and `stale-translation` reports when it changes, so an edit to `en` flags the `en-001` override, and once that is updated, the `en-AU` override made from it. Other locales' translations are still made from the source message. A translation with no recorded hash counts as current.
- Translation files for a partial locale hold only overrides; `init` already writes empty files.

## Consequences

- The configuration in the issue builds with `missing-translation: error` and no findings when only overrides exist, without per-locale severities.
- `LocaleOf<C>` stays the served locales, so typed translations and adapters see no layer.
- Per-locale output size is up to each target. The web target's sharing of inherited implementations is separate work; the Apple target writes only a variant's own resources, and those it takes from a layer, which has no table; its accessors look along the variant's served chain for the rest. Without accessors it writes full tables, because Foundation doesn't look along a chain.
