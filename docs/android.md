# The Android target

> [!WARNING]
> Experimental: the emitted API and the options will change before 1.0.

`@thomasfosterau/effect-l10n-android` compiles a project for Android. It emits string resources (`strings.xml` with `<plurals>`) that Android Studio and translation tools understand, and typed Kotlin accessors that read them, for Views and Jetpack Compose ([ADR 0004](adr/0004-typed-native-accessors.md), [ADR 0027](adr/0027-android-output.md)).

```kotlin
Text(L10n.Basket.items(count = 3)) // "3 items in your basket"
```

The accessors need `minSdk` 26, or 24 with [core library desugaring](https://developer.android.com/studio/write/java8-support#library-desugaring) for `java.time`.

## Step by step

### 1. Install

In the repository that holds your messages (often an `l10n/` folder beside the Gradle modules):

```sh
vp add -D @thomasfosterau/effect-l10n @thomasfosterau/effect-l10n-android effect
```

### 2. Configure

`npx effect-l10n init` in the Gradle project's root writes a config, a sample catalog and translation files, with the app module's `namespace` ([`init`](cli.md)). To keep the messages in a folder of their own, as here, run it there with `--target android --android-namespace com.example.app`, and add an `outDir`:

```ts
// l10n/effect-l10n.config.ts
import { defineConfig } from "@thomasfosterau/effect-l10n/Config";
import { android } from "@thomasfosterau/effect-l10n-android/AndroidTarget";

export default defineConfig({
  sourceLocale: "en",
  locales: ["en", "de", "ar", "pl", "ja"],
  catalogs: ["src/**/*.messages.ts"],
  outDir: "../app/build/l10n",
  targets: [
    android({
      kotlin: { package: "com.example.app.l10n", namespace: "com.example.app", compose: true },
    }),
  ],
});
```

The target writes to `<outDir>/android/`. Its options:

| Option             | Default          | What it does                                                                                     |
| ------------------ | ---------------- | ------------------------------------------------------------------------------------------------ |
| `kotlin`           | required         | The accessors' settings, below; `false` emits only resources                                     |
| `kotlin.package`   | required         | The package the accessors are in                                                                 |
| `kotlin.namespace` | `kotlin.package` | The Gradle module's `namespace`, where its `R` is                                                |
| `kotlin.name`      | `"L10n"`         | The accessors' object                                                                            |
| `kotlin.access`    | `"public"`       | Their visibility: `public` or `internal`                                                         |
| `kotlin.compose`   | `false`          | Also emit `@Composable` variants, which need Compose UI 1.9 or later                             |
| `file`             | `"strings"`      | The resource files' name, for a module that has a `strings.xml` of its own                       |
| `prefix`           | `""`             | What every resource name starts with, for a module with a `resourcePrefix`                       |
| `markup`           | `"strip"`        | `strip` drops markup; `html` writes it as HTML for `Html.fromHtml`                               |
| `bidiIsolation`    | `"default"`      | `default` wraps placeholders in Unicode isolates as the reference formatter does; `none` doesn't |

### 3. Write messages

```ts
// l10n/src/basket.messages.ts
import * as Message from "@thomasfosterau/effect-l10n/Message";

export const basket = {
  items: Message.make(
    ".input {$count :integer} .match $count 0 {{Your basket is empty}} one {{{$count} item in your basket}} * {{{$count} items in your basket}}",
    { description: "How many items are in the basket" },
  ),
};
```

Translations are TypeScript modules or JSON files in `translations/`, as for every target ([authoring](authoring.md)).

### 4. Compile from Gradle

Register a task that runs the compiler, and run it before the build reads the sources:

```kotlin
// app/build.gradle.kts
android {
    sourceSets["main"].res.directories.add("build/l10n/android/res")
    sourceSets["main"].kotlin.directories.add("build/l10n/android/kotlin")
}

val compileMessages = tasks.register<Exec>("compileMessages") {
    val messages = rootDir.resolve("l10n")
    workingDir = messages
    commandLine("npx", "effect-l10n", "compile", "--target", "android")
    inputs.files(fileTree(messages) { exclude("node_modules") })
        .withPathSensitivity(PathSensitivity.RELATIVE)
    outputs.dir(layout.buildDirectory.dir("l10n"))
}

tasks.named("preBuild") {
    dependsOn(compileMessages)
}
```

Gradle runs it again only when something in `l10n/` changes, and it works with the configuration cache. Install the folder's npm dependencies first. To build without Node, set `outDir` to a folder you commit, such as `../app/src/main/l10n`, and run the compiler yourself; [`examples/android`](../examples/android) is laid out like that.

If the app has a `strings.xml` of its own, both are merged; only names both define clash.

### 5. List the languages

For Android 13's per-app language setting, point the manifest at the generated list:

```xml
<application android:localeConfig="@xml/locales_config" …>
```

### 6. Call the accessors

```kotlin
import com.example.app.l10n.L10n

L10n.greeting(resources, name = "Ana")          // in an activity, a view or a service
L10n.Basket.total(resources, amount = 12.5, `when` = Instant.now())
```

In Compose, import the variant without `resources`, which reads the composition's:

```kotlin
import com.example.app.l10n.greeting

Text(L10n.greeting(name = "Ana"))
```

A message ID becomes nested objects and a function: `basket.items` is `L10n.Basket.items(resources, count)`. Parameters are typed from the functions the source reads them through: `Instant` for `:date`, `:time` and `:datetime`; `Int` when only `:integer` or `:offset` reads it; `Double` for other numbers; `List<String>` for `:l10n:list`; `String` otherwise. A message's description and context become its KDoc and the resource's comment for translators. The Kotlin builds without warnings, in explicit API mode too.

The language is whichever one Android found the resources in, so the text, its plural rules and its number formats always agree. A message with no translation there shows text from another language or script, and the accessor formats that in its own: English in a French app has English plurals, numbers, dates and direction. Text inherited within a language keeps the app's locale, so `en-AU` text from `en-001` has Australian dates. For another language, pass the resources of a context made with `createConfigurationContext`.

### HTML

With `markup: "html"`, `{#b}`, `{#i}` and the like become tags in the text, and everything else in it, values included, is escaped, so a name such as `<Ana>` shows as it is. **Every** message is then HTML: show each one through `Html.fromHtml(text, Html.FROM_HTML_MODE_COMPACT)`, or `AnnotatedString.fromHtml(text)` in Compose.

### The time zone

A `:date`, `:time` or `:datetime` placeholder with a `timeZone` option uses that zone. Any other uses `L10n.timeZone` if the app has set it, then the config's [`timeZone`](authoring.md#the-time-zone), then the device's. `L10n.timeZone` is for the whole process.

## Output

| File                                | Contents                                                             |
| ----------------------------------- | -------------------------------------------------------------------- |
| `res/values/<file>.xml`             | Every message in the source locale                                   |
| `res/values-<qualifier>/<file>.xml` | Every message in another locale: `values-pt-rBR`, `values-b+sr+Latn` |
| `res/xml/locales_config.xml`        | The project's locales                                                |
| `kotlin/<package>/<name>.kt`        | The typed accessors                                                  |
| `kotlin/<package>/<name>Support.kt` | Lookup, plural rules, and ICU formatting as `Intl` formats           |
| `kotlin/<package>/<name>Compose.kt` | The `@Composable` variants, with `compose: true`                     |

Every locale's table has every message: Android falls back per resource, so a table with gaps would mix languages in one screen. That includes a [regional variant](authoring.md#regional-variants), whose table has what it inherits. A message marked `doNotTranslate` whose text is the same everywhere is only in `values/`, with `translatable="false"`.

Android treats `values/` as English when it matches a user's languages, so a project with another source locale has a second copy of its table under that locale's own qualifier. Hebrew, Indonesian and Yiddish use Android's `iw`, `in` and `ji`.

With accessors, two more resources in each table tell them about it: `l10n_localization`, its locale, and `l10n_categories`, its plural categories.

## How messages map

- **Resource names** are the message ID in `snake_case`: `checkout.totalPrice` is `checkout_total_price`. Two messages that need the same name are an error.
- **Plural selection on one cardinal selector** (`:number`, `:integer`, `:percent`) is a `<plurals>`, so translators see one entry with `one`, `few`, `other` and so on. Exact keys (`0`) are separate resources, `<id>__count_0`. A message that isn't translated into every language is a `<string>` per category instead (`<id>__count_one`), because one language's table may not be able to hold another's categories.
- **Every other selector** (`:string`, a second plural, `select=ordinal`, `select=exact`) is decided in Kotlin, which picks between resources named after the keys (`<id>__gender_female`, `<id>__place_few`).
- **Plural categories** come from CLDR's rules, generated into `<name>Support.kt` for the project's locales, and are read from the number's digits as its options show them, as `Intl.PluralRules` does: `1.0` is `other` in English. `Resources.getQuantityString` can't be used on its own: it takes an `Int`, and follows the rules of the device's first language even when the text is in another.
- **Placeholders** are formatted in Kotlin with `android.icu`, set up as the reference formatter sets up `Intl`, and passed to the resource as `%1$s`. Literal text and fallbacks are written into the resource.
- **Lists** (`:l10n:list`) and **relative times** (`:l10n:relativeTime`) use CLDR's patterns, as Node's ICU ships them, written into the accessor for each locale. A list item that runs the other way from the locale goes in a bidi isolate, as in the reference, unless `bidiIsolation` is `none`.

With `kotlin: false`, nothing makes the choices or formats the values: the app has to, from the names above. Plurals are then always `<plurals>`, and Android picks a category by its own rules, for untranslated text too. `validate` then finds a message used only by its own name, not by one of its keys' (`party_invite__gender_female`).

Linux CI checks the resources against the reference formatter, over the MessageFormat 2 conformance suite and plural-heavy messages; compiles them with `aapt2`; and builds, lints and tests `examples/android`, whose Robolectric tests compare each accessor's output with the reference's in English (and `en-AU`), German, Arabic, Polish and Japanese.

## Limitations

Android's ICU can't do everything `Intl` does. The compiler reports each case as an `unsupported-feature` error for the message and locale, rather than emitting text that would differ from the reference:

- `roundingPriority`, `trailingZeroDisplay`, the `halfCeil` and `halfFloor` rounding modes, and `useGrouping` of `always` or `min2`;
- units added to Android after API 24, and calendars it has no equivalent for;
- options other than `currency` and `timeZone` set by a variable, and any option of a plural selector;
- a list passed on to another function;
- with `markup: "html"`, a markup option set by a variable;
- any project's own function.

Some differences are between versions of the same data rather than features. Each Android version ships its own CLDR, so a device can write a date, a currency's name or a space differently from the reference: Android writes `1 ユーロ` where newer data has `1ユーロ`. Before Android 11, a currency's narrow symbol is its ordinary one.
