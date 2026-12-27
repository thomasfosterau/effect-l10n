# Vite example

A page without a framework, whose messages the [Vite plugin](../../docs/vite.md) compiles to virtual modules. Nothing generated is on disk except `effect-l10n.d.ts`, which types them.

`vp run -r build` at the repository's root first, then `vp dev` here. Edit `src/app.messages.ts` or `translations/de.json`: the page updates without reloading, so the language you switched to stays.

`dev.test.ts` checks that in Chromium: `vp exec playwright install chromium`, or name one with `CHROMIUM_PATH`.
