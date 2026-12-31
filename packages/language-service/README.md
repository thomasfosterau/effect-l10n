# @thomasfosterau/effect-l10n-language-service

Editor support for effect-l10n messages: MessageFormat 2 errors as you type, a preview on hover, and completion of variables and functions. Private until its first release.

- `effect-l10n-language-server` is a language server for any editor that can start one. It reads files through TypeScript 7.1's experimental API.
- The package itself is a plugin for editors on TypeScript 5 or 6, listed in `tsconfig.json`:

  ```jsonc
  {
    "compilerOptions": {
      "plugins": [
        { "name": "@thomasfosterau/effect-l10n-language-service", "locales": ["en", "de"] },
      ],
    },
  }
  ```

See [the editor guide](../../docs/editor.md).
