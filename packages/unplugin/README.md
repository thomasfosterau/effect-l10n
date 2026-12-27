# @thomasfosterau/effect-l10n-unplugin

The effect-l10n plugins for webpack, Rspack and esbuild, and a config helper for Next.js under Turbopack or webpack. They compile messages when a build starts, and again as they are edited. The output is files on disk or, except in Next.js, virtual modules. Private until its first release.

```js
// webpack.config.js
import { effectL10n } from "@thomasfosterau/effect-l10n-unplugin/Webpack";

// plugins: [effectL10n({ output: "virtual" })]
```

`./Rspack` and `./Esbuild` export the same function, and `./Next` exports `withEffectL10n`. See [the guide](../../docs/bundlers.md).
