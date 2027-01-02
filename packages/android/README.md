# @thomasfosterau/effect-l10n-android

The effect-l10n Android target: string resources (`strings.xml` with `<plurals>`) and typed Kotlin accessors, for Views and Jetpack Compose, that format each value with Android's ICU as the reference MessageFormat 2 formatter does with `Intl`. Private until its first release.

```ts
import { android } from "@thomasfosterau/effect-l10n-android/AndroidTarget";

// effect-l10n.config.ts: targets: [android({ kotlin: { package: "com.example.app" } })]
```

See [the Android target guide](../../docs/android.md).

The package also has the Compose Multiplatform target: `composeResources` string tables and accessors in common Kotlin, for Android, iOS, desktop and web.

```ts
import { compose } from "@thomasfosterau/effect-l10n-android/ComposeTarget";

// targets: [compose({ kotlin: { package: "com.example.app.l10n", resources: "com.example.app.resources" } })]
```

See [the Compose Multiplatform guide](../../docs/compose.md).
