# 0028. The documentation site is VitePress over `docs/`

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

The guides are Markdown in `docs/`, read on GitHub and by agents working in the repository. A site adds navigation, search, a page to land on, and the references that are only in the code. Nothing checked the guides' samples, and one imported a function from a module that doesn't export it.

Options considered: Starlight, which is stable but reads only its own `src/content/docs`, so each page would be copied there and given front matter; VitePress 1.6, which needs Vite 5 beside this repository's Vite 8; and VitePress 2, which runs on Vite 8 and is an alpha.

## Decision

- VitePress 2, pinned to an exact version, renders `docs/` in place. A page stays plain Markdown with relative links, so it reads the same on GitHub.
- What the code already says is generated: the config reference (`config.md`, committed so that GitHub shows it, and checked by a test) from the schemas that decode a config, each key of which carries its description; and the authoring API reference, when the site is built, from the declarations and doc comments the core package publishes.
- `vp run check` type-checks every TypeScript and JavaScript sample. What a sample leaves out, such as an import, is in an HTML comment before it, where a reader doesn't see it. The primer's messages are formatted by a test.
- CI builds the site with everything else, which fails on a dead link. A push to `trunk` deploys it to GitHub Pages.

## Consequences

- An upgrade of VitePress may break the site until it leaves alpha; nothing published depends on it.
- Svelte, Swift and Kotlin samples aren't checked. The examples hold tested versions of most.
- A target's options are documented in its schema, not in its guide.
