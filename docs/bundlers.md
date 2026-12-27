# webpack, Rspack, esbuild and Next.js

> [!WARNING]
> Experimental, and not published yet: the options will change before 1.0.

`@thomasfosterau/effect-l10n-unplugin` compiles a project's messages as part of the bundler: when a build starts, and again in watch mode as you edit them. It replaces running `effect-l10n compile` or `watch` beside it. For Vite, use [its own plugin](vite.md).

The messages, translations and web target's options stay in `effect-l10n.config.ts` ([authoring](authoring.md), [the web target](web.md)).

## webpack

```js
// webpack.config.js
import { effectL10n } from "@thomasfosterau/effect-l10n-unplugin/Webpack";

export default { plugins: [effectL10n()] };
```

It needs webpack 5.

## Rspack

```js
// rspack.config.js
import { effectL10n } from "@thomasfosterau/effect-l10n-unplugin/Rspack";

export default { plugins: [effectL10n()] };
```

It needs Rspack 2.

## esbuild

```js
import { effectL10n } from "@thomasfosterau/effect-l10n-unplugin/Esbuild";
import { build } from "esbuild";

await build({
  entryPoints: ["src/main.ts"],
  bundle: true,
  outdir: "dist",
  plugins: [effectL10n()],
});
```

It needs esbuild 0.28, and `bundle: true` for virtual modules.

## Next.js

```ts
// next.config.ts
import { withEffectL10n } from "@thomasfosterau/effect-l10n-unplugin/Next";

export default withEffectL10n({ reactStrictMode: true });
```

It needs Next.js 16, and works the same under Turbopack and webpack. The first argument is your config, or a function that returns it; the second is the options below, without `output` and `declarations`. The output is always files on disk, which the app imports from `generated/l10n/web/`.

## Files on disk, or virtual modules

By default the plugins write the files the CLI would, to `generated/l10n/web/`. With `output: "virtual"` they write none of them, and the app imports the same modules as `virtual:effect-l10n/messages.js` and so on. A generated `effect-l10n.d.ts` types them. [The Vite plugin's guide](vite.md#files-on-disk-or-virtual-modules) says when to choose which.

## While you edit

An edit to a catalog, a translation, the config, or a file one of them imports builds the project again.

Errors in the messages fail a build. In watch mode, webpack, Rspack and esbuild report them as errors of the compilation. `next dev` prints them in the terminal and keeps the last output.

A new catalog is noticed at once if it is under the directory its glob starts with, such as `src` for `src/**/*.messages.ts`. If the glob starts with a wildcard, that is only so beside an existing catalog; elsewhere, it is noticed at the next edit.

esbuild doesn't notice an edit made while it is building; save the file again.

Node loads your catalogs, as it does for the CLI. A relative import needs its extension (`./copy.ts`), and `tsconfig.json` paths don't apply.

## Options

| Option         | Default                 | Meaning                                                                  |
| -------------- | ----------------------- | ------------------------------------------------------------------------ |
| `cwd`          | the bundler's own       | The project's directory                                                  |
| `config`       | `effect-l10n.config.ts` | The config file, relative to `cwd`                                       |
| `target`       | `web`                   | The config's target to build; the CLI builds the others                  |
| `output`       | `disk`                  | `disk` or `virtual`                                                      |
| `outDir`       | the config's `outDir`   | Where `disk` writes                                                      |
| `declarations` | `effect-l10n.d.ts`      | Where `virtual` writes its types, relative to `cwd`; `false` writes none |

The bundler's own directory is `context` for webpack and Rspack, `absWorkingDir` for esbuild, and where you run `next`.

Examples: [webpack](../examples/webpack), [Rspack](../examples/rspack), [esbuild](../examples/esbuild) and [Next.js](../examples/nextjs).
