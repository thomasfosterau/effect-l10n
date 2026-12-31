# @thomasfosterau/effect-l10n-interchange

Exchange formats for effect-l10n's `export` and `import` commands that need a parser of their own. For now that is XLIFF 2, for translation tools. Private until its first release.

```ts
// effect-l10n.config.ts
import * as Config from "@thomasfosterau/effect-l10n/Config";
import * as Xliff from "@thomasfosterau/effect-l10n-interchange/Xliff";

export default Config.defineConfig({
  sourceLocale: "en",
  locales: ["en", "de"],
  catalogs: ["src/**/*.messages.ts"],
  exchange: [Xliff.xliff2()],
});
```

```sh
effect-l10n export 'xliff/{locale}.xlf'
effect-l10n import 'xliff/{locale}.xlf'
```

See [the guide](https://github.com/thomasfosterau/effect-l10n/blob/trunk/docs/interchange.md#xliff-2).
