# Compose Multiplatform

> [!WARNING]
> Experimental: the emitted API and the options will change before 1.0.

The `compose` target, in `@thomasfosterau/effect-l10n-android`, compiles a project for [Compose Multiplatform](https://www.jetbrains.com/compose-multiplatform/). It emits `composeResources` string tables and typed Kotlin accessors in common code, so Android, iOS, desktop and web share one set of messages ([ADR 0034](adr/0034-compose-multiplatform-output.md)).

```kotlin
Text(L10n.Basket.items(count = 3)) // "3 items in your basket"
```

For an app that is only for Android, use [the Android target](android.md): its resources work in Views, manifests and Android's own tools too.

It is tested with Compose Multiplatform 1.13 and Kotlin 2.5. Messages that format a date or time need [kotlinx-datetime](https://github.com/Kotlin/kotlinx-datetime) 0.9 or later.

## Step by step

### 1. Install

In the repository that holds your messages, such as an `l10n/` folder beside the Gradle modules:

```sh
vp add -D @thomasfosterau/effect-l10n @thomasfosterau/effect-l10n-android effect
```

### 2. Configure

```ts
// l10n/effect-l10n.config.ts
import { defineConfig } from "@thomasfosterau/effect-l10n/Config";
import { compose } from "@thomasfosterau/effect-l10n-android/ComposeTarget";

export default defineConfig({
  sourceLocale: "en",
  locales: ["en", "de", "ar", "pl", "ja"],
  catalogs: ["src/**/*.messages.ts"],
  outDir: "../shared/build/l10n",
  targets: [
    compose({
      kotlin: { package: "com.example.app.l10n", resources: "com.example.app.resources" },
    }),
  ],
});
```

`resources` is the package of the `Res` class that Compose's Gradle plugin generates. The target writes to `<outDir>/compose/`, and [config](config.md#the-compose-multiplatform-target) lists its options.

### 3. Compile from Gradle

Name the same package in the shared module, point Compose at the generated resources, and add the accessors to the common code:

```kotlin
// shared/build.gradle.kts
val compileMessages = tasks.register<Exec>("compileMessages") {
    val messages = rootDir.resolve("l10n")
    workingDir = messages
    commandLine("npx", "effect-l10n", "compile", "--target", "compose")
    inputs.files(fileTree(messages) { exclude("node_modules") })
        .withPathSensitivity(PathSensitivity.RELATIVE)
    outputs.dir(layout.buildDirectory.dir("l10n"))
}

kotlin {
    sourceSets {
        commonMain {
            kotlin.srcDir(compileMessages.map { layout.buildDirectory.dir("l10n/compose/kotlin").get() })
            dependencies {
                implementation("org.jetbrains.compose.components:components-resources:1.13.0")
                implementation("org.jetbrains.kotlinx:kotlinx-datetime:0.9.1") // for dates and times
            }
        }
    }
}

compose.resources {
    packageOfResClass = "com.example.app.resources"
    customDirectory(
        sourceSetName = "commonMain",
        directoryProvider = compileMessages.map {
            layout.buildDirectory.dir("l10n/compose/composeResources").get()
        },
    )
}
```

A source set has one resource directory, so a module that has images or fonts of its own needs them in another source set or module, or the messages in a module of their own. To build without Node, set `outDir` to a folder you commit and run the compiler yourself; [`examples/compose`](../examples/compose) is laid out like that.

### 4. Call the accessors

```kotlin
import com.example.app.l10n.L10n

Text(L10n.greeting(name = "Ana"))
Text(L10n.Basket.total(amount = 12.5, `when` = Clock.System.now()))
```

Outside a composition, pass an environment to the suspending variant:

```kotlin
val title = L10n.greeting(getSystemResourceEnvironment(), name = "Ana")
```

Names, parameter types and comments are those of [the Android target](android.md#_6-call-the-accessors), except that an instant is a `kotlin.time.Instant`. `L10n.timeZone`, where a message needs one, is a `kotlinx.datetime.TimeZone`.

On the web, Compose loads resources after the first composition, and an accessor returns an empty string until they arrive, as `stringResource` does.

## Languages

Compose chooses the table, and differs from Android in two ways:

- **Regions match exactly.** A device in `es-MX` reads `es-MX`'s table or `es`'s, never `es-419`'s, and one in `de-AT` doesn't read `de-CH`'s. List each region you have text for, and the language on its own for the rest.
- **The default table is the source language's,** whatever the device's second language is.

Some devices don't say which script they use, so a locale with a script has tables under the names they look for as well: `zh-Hant`'s text is also in `values-zh-rTW`, `values-zh-rHK` and `values-zh-rMO`, and `zh-Hans`'s in `values-zh`.

## Output

| File                                             | Contents                                                 |
| ------------------------------------------------ | -------------------------------------------------------- |
| `composeResources/values/<file>.xml`             | Every message in the source locale                       |
| `composeResources/values-<qualifier>/<file>.xml` | Every message in another locale                          |
| `kotlin/<package>/<name>.kt`                     | The typed accessors                                      |
| `kotlin/<package>/<name>Messages.kt`             | Which resource each message reads, and its arguments     |
| `kotlin/<package>/<name>Formats.kt`              | How each language writes the project's numbers and dates |
| `kotlin/<package>/<name>Support.kt`              | Lookup, plural rules and formatting, the same everywhere |

Messages become resources as they do [for Android](android.md#how-messages-map), with two differences. Each plural category is a `<string>` of its own (`basket_items__count_one`), because Compose's plurals take whole numbers and follow the device's language rather than the text's. Values are formatted by the generated Kotlin, from patterns the compiler reads from `Intl`, so a number or date is the same text on every platform and doesn't change with the device's system version.

With `kotlin: false`, a message with one plural selector is a `<plurals>`, and the app reads the resources and formats the values itself.

CI builds [`examples/compose`](../examples/compose) for Android and iOS, and compares about 12,000 texts with the reference formatter's, in 25 locales, on the JVM and an iOS simulator.

## Limitations

The compiler reports each of these as an `unsupported-feature` error:

- a `:currency` whose code is set by a variable ([#303](https://github.com/thomasfosterau/effect-l10n/issues/303));
- `timeZoneStyle`, and dates in calendars other than the Gregorian and Buddhist ones. A language whose usual calendar is another, such as Persian, needs `calendar=gregory`;
- `roundingPriority`, `trailingZeroDisplay`, and `useGrouping` of `always` or `min2`;
- options other than `timeZone` set by a variable, and any option of a plural selector;
- a list passed on to another function;
- any project's own function.

Markup is always removed.
