# @thomasfosterau/effect-l10n-language-service

Editor support for effect-l10n messages, as a TypeScript language-service plugin: MessageFormat 2 errors as you type, a preview on hover, and completion of variables and functions. Private until its first release.

```jsonc
// tsconfig.json
{
  "compilerOptions": {
    "plugins": [
      { "name": "@thomasfosterau/effect-l10n-language-service", "locales": ["en", "de"] },
    ],
  },
}
```

It needs TypeScript 5 or 6 in the editor: TypeScript 7 doesn't load plugins. See [the editor guide](../../docs/editor.md).
