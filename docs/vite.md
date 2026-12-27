# The Vite plugin

> [!WARNING]
> Experimental, and not published yet: the options will change before 1.0.

`@thomasfosterau/effect-l10n-vite` compiles a project's messages as part of Vite: when a build or the dev server starts, and again as you edit them. For webpack, Rspack, esbuild and Next.js, see [the other bundlers](bundlers.md). It needs Vite 8, or Vite+, and replaces running `effect-l10n compile` or `watch` beside it.

```ts
// vite.config.ts
import { effectL10n } from "@thomasfosterau/effect-l10n-vite/VitePlugin";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [effectL10n()] });
```

The messages, translations and web target's options stay in `effect-l10n.config.ts` ([authoring](authoring.md), [the web target](web.md)).

## Files on disk, or virtual modules

By default the plugin writes the files the CLI would, to `generated/l10n/web/`, and the app imports them from there. With `output: "virtual"` it writes none of them, and the app imports the same modules by name:

```ts
import * as m from "virtual:effect-l10n/messages.js";
import { getLocale } from "virtual:effect-l10n/runtime.js";
```

| File on disk              | Virtual module                                |
| ------------------------- | --------------------------------------------- |
| `messages.js`             | `virtual:effect-l10n/messages.js`             |
| `messages/<id>.js`        | `virtual:effect-l10n/messages/<id>.js`        |
| `runtime.js`, `server.js` | `virtual:effect-l10n/runtime.js`, `server.js` |

TypeScript can't see a virtual module, so the plugin writes one declaration file, `effect-l10n.d.ts`, that types them all. Include it in `tsconfig.json`. Commit it if you check types without building first; otherwise ignore it. Virtual modules need the web target's `output: "js"`, its default.

Choose files on disk when other tools read the output: a server Vite doesn't bundle, a test runner without the plugin, or a reviewer.

## In development

An edit to a catalog, a translation, the config, or a file one of them imports builds the project again, and only the modules that changed are replaced. Like any other module, a message updates the page without a reload when something that imports it accepts updates. Svelte, React and Vue components do that themselves; code without a framework calls `import.meta.hot.accept()`, as [the example](../examples/vite) does. The runtime isn't replaced, so the page keeps its locale.

Errors in the messages show in Vite's overlay and the terminal, and the page keeps working from the last output. That includes `missing-translation`, an error by default, so a new message shows the overlay until it is translated; set its [severity](diagnostics.md) to `warning` to keep it in the terminal. Warnings only go to the terminal.

A build fails if the messages have errors.

## Options

| Option         | Default                 | Meaning                                                                  |
| -------------- | ----------------------- | ------------------------------------------------------------------------ |
| `cwd`          | Vite's `root`           | The project's directory                                                  |
| `config`       | `effect-l10n.config.ts` | The config file, relative to `cwd`                                       |
| `target`       | `web`                   | The config's target to build; the CLI builds the others                  |
| `output`       | `disk`                  | `disk` or `virtual`                                                      |
| `outDir`       | the config's `outDir`   | Where `disk` writes                                                      |
| `declarations` | `effect-l10n.d.ts`      | Where `virtual` writes its types, relative to `cwd`; `false` writes none |

`vite build --watch` builds again when a file it has read changes. It doesn't notice a new catalog until then; the dev server does.
