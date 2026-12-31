# Editor support

> [!WARNING]
> Experimental, and not published yet: the options will change before 1.0.

`@thomasfosterau/effect-l10n-language-service` is a TypeScript plugin that reads the MessageFormat 2 text in your code as you write it. It works in any editor that uses TypeScript's own language server, on TypeScript 5 or 6.

> [!IMPORTANT]
> TypeScript 7 ignores language-service plugins. A project can compile with TypeScript 7 and still use the plugin, if the editor runs TypeScript 6. Otherwise, `effect-l10n validate` and `watch` report the same mistakes ([the CLI](cli.md)).

## Setting it up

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

VS Code loads a project's plugins only when it runs the project's TypeScript: run **TypeScript: Select TypeScript Version**, then **Use Workspace Version**. The plugin has its own options because it doesn't run your `effect-l10n.config.ts`.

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
