# Jetpack Compose with the Android target

A Compose app whose messages come from [`messages.json`](messages.json), in English, German, Arabic, Polish and Japanese, with `en-AU` as a regional variant that overrides one of them:

- `app/src/main/l10n`: the string resources and their typed accessors, `L10n`.
- `app/src/main/kotlin`: an activity that reads them.
- `app/src/debug/checks` and `app/src/debug/escapes`: more of the target's output, only for the tests: each way of formatting a value, and text that is awkward in XML.
- `app/src/test`: Robolectric tests of every accessor, in every language, against what the reference MessageFormat formatter gives for the same values, and on devices whose languages aren't the app's.

`app/src/main/l10n`, `app/src/debug` and `app/src/test/generated` are generated. The Android target's own tests regenerate them, along with the expectations, and fail when they are out of date:

```sh
cd packages/android
vp test run src/Example.test.ts -u
```

With Java 21 and an Android SDK (`ANDROID_HOME`):

```sh
cd examples/android
./gradlew :app:assembleDebug :app:lintRelease :app:testDebugUnitTest
```

Lint the release variant: the tests' own resources aren't in every language, which lint reports in the debug one.

An app compiles its messages with a config instead; see [the Android target guide](../../docs/android.md).
