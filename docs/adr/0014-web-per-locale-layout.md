# 0014. Web output: a tree per locale for per-locale builds

- **Status:** Accepted
- **Date:** 2026-12-10

## Context

[ADR 0011](0011-web-split-layout.md) offers two layouts. `inline` ships every locale of each imported message, which reached 119 kB gzipped at 40 locales of paragraph-length text. `split` ships one locale's text, but keeps a loader per message per locale in the entry and costs a request per message. A statically built or edge-rendered app can be built once per locale, and needs neither: one locale's text, inlined, with no loader and no locale map.

## Decision

- **`layout: "perLocale"` is a third option.** It emits the inline tree and, beside it, a tree per locale: `messages/<locale>/<id>.js` exports the message as a plain function in that locale, its fallback chain already resolved, and `messages/<locale>.js` re-exports them. The helpers stay in `internal.js`.
- **The trees share export names and `Message` types**, so an app switches layout without changing its code. The build picks a locale's tree: a bundler alias, `package.json` subpath imports under a condition, or an import map. Unaliased imports get the inline tree, for development.
- **A per-locale message formats in its own locale**, whatever the runtime's current locale, and throws when called with another `locale` option rather than formatting in the wrong one.
- **The benchmark measures it** with the other layouts.

## Consequences

- With twenty messages, a visitor downloads 4.3 kB gzipped with short text and 7.0 kB with long text, whatever the number of locales (`docs/web.md`, Benchmarks).
- Each locale is a build of its own: the app or its host routes each request to its locale's build, and changing locale means loading the other build's page.
- The output grows by a file per message per locale; only the chosen tree reaches the bundle.
- The planned Vite plugin can run one build per locale and set the alias itself.
