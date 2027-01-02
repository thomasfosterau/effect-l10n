# Compose Multiplatform

One Compose screen for Android, iOS and the desktop, whose messages are those of [the Android example](../android/messages.json):

- `shared/src/commonMain/l10n`: the `composeResources` string tables and their typed accessors, `L10n`.
- `shared/src/commonMain/kotlin`: the screen that reads them, and in `iosMain` the view controller an iOS app shows it with.
- `androidApp`: an Android app of it.
- `shared/src/commonTest`: tests of every accessor, in every language, against what the reference MessageFormat formatter gives for the same values, on the JVM and an iOS simulator. `commonTest/l10n` is more of the target's output, only for them: each way of formatting a value, and text that is awkward in XML.

Each `l10n` folder and `commonTest/generated` are generated. The Android package's own tests regenerate them, and fail when they are out of date:

```sh
cd packages/android
vp test run src/ComposeExample.test.ts -u
```

With Java 21 and an Android SDK (`ANDROID_HOME`):

```sh
cd examples/compose
./gradlew :androidApp:assembleDebug :shared:jvmTest
```

On a Mac with Xcode:

```sh
./gradlew :shared:linkDebugFrameworkIosSimulatorArm64 :shared:iosSimulatorArm64Test
```

An app compiles its messages with a config instead; see [the Compose Multiplatform guide](../../docs/compose.md).
