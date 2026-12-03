# @thomasfosterau/effect-l10n-apple

The effect-l10n Apple target: a String Catalog (or legacy `.strings` and `.stringsdict` tables) and typed Swift accessors that format each value with Foundation as the reference MessageFormat 2 formatter does with `Intl`. Private until its first release.

```ts
import { apple } from "@thomasfosterau/effect-l10n-apple/AppleTarget";

// effect-l10n.config.ts: targets: [apple({ swift: { bundle: "module" } })]
```

See [the Apple target guide](../../docs/apple.md).
