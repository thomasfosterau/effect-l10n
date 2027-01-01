# 0031. A language server checks message text on TypeScript 7

- **Status:** Accepted
- **Date:** 2026-12-31

## Context

The plugin of [ADR 0030](0030-editor-support.md) does nothing on TypeScript 7, which loads no language-service plugins. New editor support is for TypeScript 7 only.

TypeScript 7.1 has an experimental API (`typescript/async`) that parses text it is given, without a project or a file on disk. Its other route into an editor, response middleware, works only from a VS Code extension.

## Decision

- `effect-l10n-language-server`, in `@thomasfosterau/effect-l10n-language-service`, is a language server that an editor runs beside TypeScript's own. It works in any editor that can start one, and answers only for message text.
- It parses each open file through `typescript/async`, so it reads what is in the editor, not what is saved. It finds messages by imports and syntax, as the plugin does, with the same code: the two TypeScripts' trees have the parts it reads in common.
- It depends on an exact version of TypeScript, and doesn't use the project's. The API may change in any release, and parsing doesn't depend on the project. A project on TypeScript 6 can use the server too.
- The protocol is written here, over Effect's streams, rather than taken from a library: the server needs eight methods and a length header.
- Its options are the plugin's, passed as the protocol's `initializationOptions`.
- It asks for a file's whole text on each change, and parses all of it.

## Consequences

- VS Code needs an extension to start the server ([ADR 0032](0032-vscode-extension.md)); other editors are configured with its command.
- The package installs TypeScript 7's executable, even when the project has another version of it.
- TypeScript runs as a second process, which parses but never checks types.
- A new TypeScript version may need changes here, and is taken with the repository's own.
