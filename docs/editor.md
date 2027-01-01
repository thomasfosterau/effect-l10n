# Editor support

> [!WARNING]
> Experimental, and not published yet: the options will change before 1.0.

`@thomasfosterau/effect-l10n-language-service` reads the MessageFormat 2 text in your code as you write it. It comes in two forms, which do the same things:

- a **language server**, `effect-l10n-language-server`, for any editor that can start one;
- a **plugin** for editors that run TypeScript 5 or 6. TypeScript 7 ignores plugins.

In VS Code, an extension starts the server and highlights message text.

## VS Code

Install the package as a development dependency, and the `effect-l10n` extension. The extension isn't in the Marketplace yet: build it from [`packages/vscode`](https://github.com/thomasfosterau/effect-l10n/tree/trunk/packages/vscode), whose README lists its settings. They are the [options](#options) under `effectL10n.`, and `effectL10n.packageFolder`, the folder to find the server in when that isn't the workspace folder.

The extension runs the server your project has installed, on TypeScript 7 or any other version. In a workspace you haven't trusted, it only highlights.

## The language server

For other editors, install the package as a development dependency, and have your editor run `effect-l10n-language-server` for TypeScript and JavaScript files, beside the server it already has. In Neovim 0.11 or later:

```lua
vim.lsp.config("effect_l10n", {
  cmd = { "node_modules/.bin/effect-l10n-language-server" },
  filetypes = { "typescript", "typescriptreact", "javascript", "javascriptreact" },
  root_markers = { "effect-l10n.config.ts" },
  init_options = { sourceLocale = "en", locales = { "en", "de", "ar" } },
})
vim.lsp.enable("effect_l10n")
```

The [options](#options) are the protocol's `initializationOptions`. The server brings its own copy of TypeScript 7.1, whose experimental API it reads your files with, so it doesn't matter which version your project uses. It speaks over standard input and output, and accepts `--stdio`.

## The plugin

Install the package as a development dependency, and list it in `tsconfig.json`:

```jsonc
{
  "compilerOptions": {
    "plugins": [
      {
        "name": "@thomasfosterau/effect-l10n-language-service",
        "sourceLocale": "en",
        "locales": ["en", "de", "ar"],
      },
    ],
  },
}
```

VS Code loads a project's plugins only when it runs the project's TypeScript: run **TypeScript: Select TypeScript Version**, then **Use Workspace Version**.

## Options

The server and the plugin have options of their own because they don't run your `effect-l10n.config.ts`.

| Option         | Default              | Meaning                                                                               |
| -------------- | -------------------- | ------------------------------------------------------------------------------------- |
| `sourceLocale` | `"en"`               | The locale of `Message.make` text, whose plural rules its variants are checked by     |
| `locales`      | `sourceLocale` alone | The locales a source message is previewed in                                          |
| `functions`    | `[]`                 | The names of the project's own functions, so that they are completed and not reported |

## What it does

It reads the text in `Message.make`, `Translation.make` and `Translation.partial`, where that text is a plain string or a template without `${…}`. Text made with the `Mf` builder is TypeScript already.

- **Errors.** Syntax errors, and what [validation](diagnostics.md) finds in one message on its own, such as a missing `*` variant or a variant the locale never selects. A call to a function that doesn't exist is a warning.
- **Previews.** Hover over the text to read it in each locale, with sample values for its parameters. A message with variants has a row for each. A source message is previewed in the source language's words, with each locale's numbers, dates and plural rules; a translation, in its own locale.

  ```text
  en  one  1 item
  en  *    2 items
  ```

- **Completion.** After `$`, the message's variables and the parameters named in `params`; after `:`, the functions. VS Code doesn't suggest inside strings by itself: press <kbd>Ctrl</kbd>+<kbd>Space</kbd>, or set `editor.quickSuggestions` to include `strings`.

What needs the whole project, such as a missing or stale translation, is still found by the compiler. So are mistakes in JSON translation files.
