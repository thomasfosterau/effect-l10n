# 0032. The VS Code extension starts the project's own language server

- **Status:** Accepted
- **Date:** 2026-12-31

## Context

VS Code starts a language server only through an extension. The server of [ADR 0031](0031-language-server.md) needs TypeScript 7's executable, which is a separate download for each platform, and checks messages with the engine of the version it was released with.

## Decision

- `effect-l10n-vscode`, in `packages/vscode`, is an extension over Microsoft's `vscode-languageclient`. Its name has no scope because VS Code doesn't allow one.
- It has no server of its own. It starts the one installed in each workspace folder, found as Node would find it, from `@thomasfosterau/effect-l10n-language-service/server`. A message is then checked by the version that compiles it, and one extension file works on every platform.
- That server is the project's code, so it starts only in a trusted workspace.
- Its grammar is injected into VS Code's TypeScript and JavaScript grammars. It finds messages by the names `Message.make`, `Translation.make` and `Translation.partial`, which is all a grammar can see.

## Consequences

- A project has to install the language service before the extension does more than highlight.
- In a monorepo whose workspace folder doesn't have it installed, a setting has to say which folder does.
- A message made under another name, such as an import alias, is checked but not highlighted.
