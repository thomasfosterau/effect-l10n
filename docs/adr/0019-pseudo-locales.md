# 0019. Pseudo-locales are generated when the project loads

- **Status:** Proposed
- **Date:** 2026-12-26

## Context

Pseudo-locales show untranslated text, cramped layouts and left-to-right assumptions before a translation exists. CLDR and Android reserve `en-XA` (accented) and `ar-XB` (bidirectional) for them. They are useful in development and wrong in a release, where they would also take part in locale negotiation.

Options considered: each target makes its own, which repeats the work and lets targets differ; a CLI flag, which a bundler plugin or a caller of the `Compiler` service would each have to offer too; and a config field.

## Decision

- **`pseudoLocales`** in the config lists the ones to generate, none by default. The config is TypeScript, so a project turns them on for development with its own condition.
- The project loader makes them from each source message's data model, changing only literal text, and adds them to `Project.locales` and `Project.translations`. Targets see ordinary locales.
- They are made after validation, so they raise no findings, and each falls back straight to the source locale.
- Neither tag may also be in `locales` or `layers`, because the generated text would compete with the files'.

## Consequences

- Every target, present and future, supports them without code of its own.
- Nothing stops a release build whose config lists them. The documentation shows a condition that is off unless asked for.
- `ar-XB` selects plurals and formats numbers and dates as Arabic does, over English text.
