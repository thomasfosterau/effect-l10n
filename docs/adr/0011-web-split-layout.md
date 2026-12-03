# 0011. Web output: locales inlined by default, split by choice

- **Status:** Accepted
- **Date:** 2026-12-02

## Context

ADR 0009 inlines every locale of a message into its module and leaves a module per message and locale as an option to add once measured. Inlining ships every locale of the messages an app uses; splitting ships one, but needs a loading step before formatting and costs a request and a loader per message. Paraglide JS inlines too; formatjs loads one catalog per locale, which a bundler can't tree-shake.

The benchmark in `packages/web/bench` measured both layouts, Paraglide JS and formatjs on one app of twenty messages, at 2, 10 and 40 locales, with interface-length and paragraph-length text ([the results](../web.md#benchmarks)). Splitting shipped more at every locale count with short text (15.0 kB inlined against 17.8 kB split at 40 locales), and far less with long text from 10 locales up (32.6 kB against 14.3 kB at 10, 119.4 kB against 21.3 kB at 40). Format throughput was the same in both layouts.

## Decision

- **`layout: "inline"` stays the default.** It ships the least for the common case, a few locales of interface text, and formats as soon as a message is imported.
- **`layout: "split"` is an option.** Each locale of a message is a module, `messages/<locale>/<id>.js`, that the message module imports through a loader per locale. The message modules register their loaders with the runtime, and `loadLocale(locale)` loads every registered message in a locale. Formatting in a locale that isn't loaded throws, rather than falling back to another locale silently.
- **The SSR middleware loads the request's locale** before it resolves the request.
- **The benchmark stays in the repository**, outside CI, to rerun when the output or the libraries it compares change.

## Consequences

- The docs say when to choose `split`: many locales with a lot of text per message.
- A split app awaits `loadLocale` before its first render, before a locale change without a reload, and after a lazily loaded chunk imports more messages.
- A split message keeps a loader for every locale in its module, so its entry grows with messages times locales; a single loader per locale, over one module per locale, would remove that cost but give up tree-shaking each locale's module.
