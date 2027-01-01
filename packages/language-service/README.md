# @thomasfosterau/effect-l10n-language-service

Editor support for effect-l10n messages, as a language server: MessageFormat 2 errors as you type, a preview on hover, completion of variables and functions, and which translations each message has.

```sh
vp add -D @thomasfosterau/effect-l10n-language-service
```

[The VS Code extension](https://github.com/thomasfosterau/effect-l10n/tree/trunk/packages/vscode) starts the copy a project has installed. Any other editor that can start a language server can run `effect-l10n-language-server`. It reads files through TypeScript 7.1's experimental API, whichever TypeScript the project uses.

See [the editor guide](https://github.com/thomasfosterau/effect-l10n/blob/trunk/docs/editor.md).
