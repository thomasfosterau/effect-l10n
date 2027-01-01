# 0030. Editors check message text through a TypeScript plugin

- **Status:** Superseded by [0031](0031-language-server.md)
- **Date:** 2026-12-31

## Context

A mistake in a message's text was found only by compiling. An editor should show it while the message is being written, and TypeScript's language server already has the file open.

TypeScript 5 and 6 load language-service plugins. TypeScript 7 reads `plugins` and does nothing with it, and what it offers instead doesn't fit: a content mapper can't read a `.ts` file, and its response middleware is for VS Code extensions. Editors on TypeScript 7 therefore need a server of their own.

## Decision

- A new package, `@thomasfosterau/effect-l10n-language-service`, is a plugin for TypeScript 5 and 6. It is a package because it works on TypeScript's syntax tree.
- It finds messages by the file's imports and syntax, not by types. That is quick enough for every keystroke and needs only a parsed file, so a language server could find them the same way.
- It uses the engine's own parser, validation and formatter, so it can't disagree with the compiler about a message.
- It doesn't load the project's config, which would run the project's code inside the editor. What it needs to know, such as the locales, is in its own options.
- A preview takes its values from trial: it formats the message with sample values until each variant has been selected.
- Its main module is CommonJS, which tsserver requires, and loads the ES module beside it. That needs Node 22.12 or later, or 20.19, in the editor.

## Consequences

- Nothing here helps an editor on TypeScript 7; [ADR 0031](0031-language-server.md) does.
- A message made through a wrapper function, or re-exported from another module, isn't found.
- The locales are written twice, in the config and in `tsconfig.json`.
