# 0031. A language server checks message text on TypeScript 7

- **Status:** Accepted
- **Date:** 2026-12-31

## Context

[ADR 0030](0030-editor-support.md) checked message text in a language-service plugin, which TypeScript 7 doesn't load. Editor support is for TypeScript 7 only, so the plugin is gone.

TypeScript 7.1 has an experimental API (`typescript/async`) that parses text it is given, without a project or a file on disk. Its other route into an editor, response middleware, works only from a VS Code extension.

## Decision

- `effect-l10n-language-server`, in `@thomasfosterau/effect-l10n-language-service`, is a language server that an editor runs beside TypeScript's own. It works in any editor that can start one, and answers only for message text.
- It parses each open file through `typescript/async`, so it reads what is in the editor, not what is saved. It finds messages by the file's imports and syntax, not by types, which is quick enough for every keystroke.
- It uses the engine's own parser, validation and formatter, so it can't disagree with the compiler about a message. A preview finds its values by trying samples until each variant has been selected.
- It depends on an exact version of TypeScript, and doesn't use the project's. The API may change in any release, and parsing doesn't depend on the project. A project on TypeScript 6 can use the server too.
- The protocol is written here, over Effect's streams, rather than taken from a library: the server needs eight methods and a length header.
- It doesn't load the project's config for these, which would run the project's code in the editor; [ADR 0033](0033-translation-status-in-editors.md) does for something else, when asked. What it needs to know, such as the locales, is in the protocol's `initializationOptions`.
- It asks for a file's whole text on each change, and parses all of it.

## Consequences

- VS Code needs an extension to start the server ([ADR 0032](0032-vscode-extension.md)); other editors are configured with its command.
- A message made through a wrapper function, or re-exported from another module, isn't found.
- The locales are written twice, in the config and in the editor's settings.
- The package installs TypeScript 7's executable, even when the project has another version of it.
- TypeScript runs as a second process, which parses but never checks types.
- A new TypeScript version may need changes here, and is taken with the repository's own.
