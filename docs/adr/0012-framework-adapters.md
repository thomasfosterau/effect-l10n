# 0012. Framework adapters: thin packages over a core `adapter` subpath

- **Status:** Accepted
- **Date:** 2026-12-04

## Context

The web target emits plain JavaScript: a module per message, a runtime with locale strategies and URL helpers, and an SSR middleware ([ADR 0009](0009-web-output.md)). An app in a component framework needs four things on top of it: the current locale as reactive state, rich text from `.parts()` rendered as the framework's elements, client-side navigation for the `url` strategy, and the server's locale carried into rendering.

The generated runtime is per project, typed by its own locales and messages, so an adapter can't import it; it has to take it as an argument. Nothing an app ships may import `effect` ([ADR 0003](0003-effect-at-build-time-only.md)). Most of what an adapter does doesn't depend on its framework: when the locale changes and how the runtime learns of it, and how flat parts nest into elements.

## Decision

- **The framework-neutral part lives in the core library**, as the `@thomasfosterau/effect-l10n/adapter` subpath: the generated runtime's types, the locale store and the rich-text tree. It imports nothing, not even `effect`, so it ships to the browser; an app already depends on the core library to compile its messages.
- **Each framework is its own package**, `@thomasfosterau/effect-l10n-<name>`, with its framework as a peer and its meta-framework through an optional subpath. It only wraps the store in its framework's state and renders the tree with its components. Svelte, with SvelteKit, comes first; others follow when wanted.
- **Adapters take the generated runtime as an argument**: `make(runtime)` returns the framework's API, typed by the runtime's `Locale`. The server wiring takes the generated `server.js` module.
- **The store is the source of truth in the browser.** It overwrites the runtime's `getLocale`, so messages called outside a component agree with what renders. A locale change goes through the router when the runtime has the `url` strategy, and the router's new URL sets the store; otherwise it calls `setLocale` without a reload.
- **The server passes its locale to the client as the store's initial locale**, so hydration matches.
- **Every adapter has an example app** in `examples/<meta-framework>`, built and tested end to end by `test:unit` against one shared suite.

## Consequences

- A new framework is a package that wraps the store and walks the tree; the rules for when the locale changes live in one place, tested once.
- The core library gains a subpath with no `effect` import, which its lint and boundary rules have to keep that way.
- With `layout: "split"`, the store awaits `loadLocale` before it publishes a locale; an app awaits it only before its first render.
- A meta-framework's request API moves between versions, so each example's end-to-end test is what keeps its adapter honest.
