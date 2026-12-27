---
"@thomasfosterau/effect-l10n": minor
---

`effect-l10n init` sets up the Android target. It reads the app module's `namespace` from its `build.gradle` or `build.gradle.kts`, asks for it when it can't, and takes `--target android` and `--android-namespace`. A Gradle build without an Android plugin no longer counts as an Android project.
