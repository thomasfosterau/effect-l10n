# 0018. Machine translation through a translator seam, with provenance on each draft

- **Status:** Accepted
- **Date:** 2026-12-17

## Context

Applications want a model to draft translations, of messages and of content, and to say which model drafted what. The library had no way to call a model, and a translation recorded only its text, state and `sourceHash`, so a draft's author was lost as soon as it was written.

Options considered: a provider package per vendor in this repository, which ties releases to vendor SDKs; `effect/ai`'s `LanguageModel` as the seam, which fixes prompt shape and pulls an unstable module into the core; and a small service the application fills.

## Decision

- `Translator` is a `Context.Service` with one operation, `translate(request)`, returning the drafted text and the `agent` (`provider`, `model`) that wrote it, or a `TranslatorError`. A request holds one message, so that each draft is checked, saved and retried on its own; a translator that wants to group messages can batch behind the service. The application wraps whatever client it uses; the config's `translator` holds one for the CLI.
- `Translator.gaps` lists what needs a draft: missing translations of served locales, and stale ones still `new`. Translations a person has touched (`translated`, `reviewed`, `final`) and `doNotTranslate` messages are never redrafted.
- `Translator.fill` drafts the gaps, checks each draft with the same validation as any translation, and returns rejected drafts and translator failures (`translator-failed`) as diagnostics instead of writing them. `Translator.fillStream` gives each as it arrives, and the CLI saves it before taking the next, so an interrupted run loses no draft it received. Drafts are `new`, with the `sourceHash` of the text they came from.
- Each translation may carry an `origin`: the agent and time that drafted it, and `review` (who, when, `reviewed` or `revised`) once `Translation.review` records a person's check. It round-trips through the JSON files.
- `Translator.translateText` reuses the service for plain text, so content translation records the same agent.

## Consequences

- Any model works without a dependency here, and tests use a stub service.
- Provenance survives in the translation files, so a disclosure can name the model for each translation and whether a person reviewed it.
- `effect-l10n translate` writes drafts that still need review: `new` is a state the build accepts, so shipping machine drafts is the project's choice.
