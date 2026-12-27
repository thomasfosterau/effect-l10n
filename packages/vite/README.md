# @thomasfosterau/effect-l10n-vite

The effect-l10n Vite plugin: compiles messages when a build or the dev server starts, updates the page as they are edited, and shows their errors in Vite's overlay. The output is files on disk or virtual modules. Private until its first release.

```ts
// vite.config.ts
import { effectL10n } from "@thomasfosterau/effect-l10n-vite/VitePlugin";

// plugins: [effectL10n({ output: "virtual" })]
```

See [the Vite plugin guide](../../docs/vite.md).
