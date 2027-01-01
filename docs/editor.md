# Editor support

> [!WARNING]
> Experimental, and not published yet: the options will change before 1.0.

`@thomasfosterau/effect-l10n-language-service` reads the MessageFormat 2 text in your code as you write it. It is a language server, `effect-l10n-language-server`, for any editor that can start one. In VS Code, an extension starts it and highlights message text.

## VS Code

Install the package as a development dependency, and the [effect-l10n extension](https://marketplace.visualstudio.com/items?itemName=thomasfosterau.effect-l10n-vscode):

```sh
vp add -D @thomasfosterau/effect-l10n-language-service
code --install-extension thomasfosterau.effect-l10n-vscode
```

Its settings are the [options](#options) under `effectL10n.`, and `effectL10n.packageFolder`, the folder to find the server in when that isn't the workspace folder.

The extension runs the server your project has installed, on TypeScript 7 or any other version. In a workspace you haven't trusted, it only highlights.

## Other editors

Install the package as a development dependency, and have your editor run `effect-l10n-language-server` for TypeScript and JavaScript files, beside the server it already has. In Neovim 0.11 or later:

```lua
vim.lsp.config("effect_l10n", {
  cmd = { "node_modules/.bin/effect-l10n-language-server" },
  filetypes = { "typescript", "typescriptreact", "javascript", "javascriptreact" },
  root_markers = { "effect-l10n.config.ts" },
  init_options = { runConfig = true },
})
vim.lsp.enable("effect_l10n")
```

Leave `runConfig` out for projects you don't trust, because it runs their code. The [options](#options) are the protocol's `initializationOptions`. The server brings its own copy of TypeScript 7.1, whose experimental API it reads your files with, so it doesn't matter which version your project uses. It speaks over standard input and output, and accepts `--stdio`.

## Options

With `runConfig` on, the server takes the other options from your `effect-l10n.config.ts`, and you only set one to override it. Without it, the server runs none of your project's code.

| Option         | Default                               | Meaning                                                                                                       |
| -------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `sourceLocale` | the config's, or `"en"`               | The locale of `Message.make` text, whose plural rules its variants are checked by                             |
| `locales`      | the config's, or `sourceLocale` alone | The locales a source message is previewed in                                                                  |
| `functions`    | the config's, or none                 | The names of the project's own functions, so that they are completed and not reported                         |
| `runConfig`    | `false`, or `true` in VS Code         | Runs the project's config and catalogs, for the options above and to show which translations each message has |

## What it does

It reads the text in `Message.make`, `Translation.make` and `Translation.partial`, where that text is a plain string or a template without `${…}`. Text made with the `Mf` builder is TypeScript already.

- **Errors.** Syntax errors, and what [validation](diagnostics.md) finds in one message on its own, such as a missing `*` variant or a variant the locale never selects. A call to a function that doesn't exist is a warning.
- **Translation status.** After each source message, how many of the config's other locales have a current translation, as in `2/3 translated`; hover over it for each locale. It is counted as [`effect-l10n status`](cli.md) counts it, again each time a file is saved. Two messages in one file with the same text but different translations show nothing, as does text you haven't saved yet.

  This needs [`runConfig`](#options), which the VS Code extension turns on in a workspace you trust. In Neovim, also call `vim.lsp.inlay_hint.enable()`. The project is the nearest folder above the file with an `effect-l10n.config.ts`. An editor that runs on a Node that can't run TypeScript needs `node` 22.18 or later on its `PATH`.

- **Previews.** Hover over the text to read it in each locale, with sample values for its parameters. A message with variants has a row for each. A source message is previewed in the source language's words, with each locale's numbers, dates and plural rules; a translation, in its own locale.

  ```text
  en  one  1 item
  en  *    2 items
  ```

- **Completion.** After `$`, the message's variables and the parameters named in `params`; after `:`, the functions. VS Code doesn't suggest inside strings by itself: press <kbd>Ctrl</kbd>+<kbd>Space</kbd>, or set `editor.quickSuggestions` to include `strings`.

What needs the whole project, such as a missing or stale translation, is still found by the compiler. So are mistakes in JSON translation files.
