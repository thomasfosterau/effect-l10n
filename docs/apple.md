# The Apple target

> [!WARNING]
> Experimental: the emitted API and the options will change before 1.0.

`@thomasfosterau/effect-l10n-apple` compiles a project for iOS, macOS and the other Apple platforms. It emits a String Catalog (or legacy `.strings` and `.stringsdict` tables) that Xcode and translation tools understand, and typed Swift accessors that read it ([ADR 0004](adr/0004-typed-native-accessors.md), [ADR 0010](adr/0010-apple-output.md)).

```swift
Text(L10n.Basket.items(count: 3)) // "3 items in your basket"
```

## Step by step

### 1. Install

In the repository that holds your messages (often a `l10n/` folder beside the Xcode project):

```sh
vp add -D @thomasfosterau/effect-l10n @thomasfosterau/effect-l10n-apple effect
```

### 2. Configure

```ts
// effect-l10n.config.ts
import { defineConfig } from "@thomasfosterau/effect-l10n/Config";
import { apple } from "@thomasfosterau/effect-l10n-apple/AppleTarget";

export default defineConfig({
  sourceLocale: "en",
  locales: ["en", "de", "ar", "pl", "ja"],
  catalogs: ["src/**/*.messages.ts"],
  // The folder your app target (or Swift package target) builds from.
  outDir: "../MyApp/Generated",
  targets: [apple({})],
});
```

The target writes to `<outDir>/apple/`. Its options:

| Option          | Default                                              | What it does                                                                                                                                                                                                                                                    |
| --------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `formats`       | `["xcstrings"]`                                      | `xcstrings` for a String Catalog, `strings` for `<locale>.lproj/<table>.strings` and `.stringsdict`, or both                                                                                                                                                    |
| `table`         | `"Localizable"`                                      | The table's name                                                                                                                                                                                                                                                |
| `swift`         | `{ name: "L10n", bundle: "main", access: "public" }` | The accessors' enum, the bundle the table is in (`main` for an app, `module` for a Swift package target) and their access level; `false` emits no Swift. `resource: true` adds [accessors for `LocalizedStringResource`](#strings-resolved-when-they-are-shown) |
| `markup`        | `"strip"`                                            | `strip` drops markup; `markdown` writes `{#b}`, `{#i}`, `{#s}`, `{#code}` and `{#link href=…}` as Markdown for `AttributedString(markdown:)`                                                                                                                    |
| `bidiIsolation` | `"default"`                                          | `default` wraps placeholders in Unicode isolates as the reference formatter does; `none` doesn't                                                                                                                                                                |

### 3. Write messages

```ts
// src/basket.messages.ts
import * as Message from "@thomasfosterau/effect-l10n/Message";

export const basket = {
  items: Message.make(
    ".input {$count :integer} .match $count 0 {{Your basket is empty}} one {{{$count} item in your basket}} * {{{$count} items in your basket}}",
    { description: "How many items are in the basket" },
  ),
};
```

Translations are TypeScript modules or JSON files in `translations/`, as for every target ([authoring](authoring.md)).

### 4. Compile

```ts
// build.ts
import { compile } from "@thomasfosterau/effect-l10n/node/NodeCompiler";

const { ok, report } = await compile({ cwd: import.meta.dirname });
process.stdout.write(report);
if (!ok) process.exitCode = 1;
```

```sh
vp exec node build.ts
```

### 5. Add the output to Xcode

Drag `Generated/apple/` into the app target once (as a folder reference or group); Xcode picks up `Localizable.xcstrings`, `L10n.swift` and `L10nSupport.swift`. Add each of the project's locales under **Project › Info › Localizations**.

To compile on every build, add a **Run Script** build phase before **Compile Sources**:

```sh
cd "$SRCROOT/l10n" && vp exec node build.ts
```

and list `$(SRCROOT)/l10n/src` and `$(SRCROOT)/l10n/translations` as its input files, so Xcode runs it only when messages change. Turn off **User Script Sandboxing** for the target (or list the outputs as output files), since the script writes into the source tree.

In a Swift package, set `bundle: "module"`, point `outDir` into the target's folder, declare `defaultLocalization`, and process the catalog:

```swift
.target(name: "Messages", resources: [.process("Localizable.xcstrings")])
```

Build such a package with Xcode 16.4 or later, or its `xcodebuild`: `swift build` copies a String Catalog into the bundle without compiling it. With `formats: ["strings"]`, the legacy tables work with `swift build` too.

[`examples/ios`](../examples/ios) is such a package, with legacy tables beside the catalog, a SwiftUI view, and tests in five locales and a regional variant.

### 6. Call the accessors

```swift
import Messages

L10n.greeting(name: "Ana")                  // the user's preferred localization
L10n.withLocalization("de") {               // a chosen one, for this task
  L10n.Basket.total(amount: 12.5, when: .now)
}
L10n.withTimeZone(TimeZone(identifier: "Asia/Tokyo")!) {  // dates and times there
  L10n.Basket.total(amount: 12.5, when: .now)
}
```

A message ID becomes nested enums and a function: `basket.items` is `L10n.Basket.items(count:)`. Parameters are typed from the functions the source reads them through: `Date` for `:date`, `:time` and `:datetime`; `Int` when only `:integer` or `:offset` reads it; `Double` for other numbers; `[String]` for `:l10n:list`; `String` otherwise. A message's description and context become its doc comment and the catalog's comment for translators.

The accessors are `Sendable`-safe and build without warnings in Swift 6 language mode. The localization is the task-local override, else the first of `Bundle.preferredLocalizations(from:)` among the project's locales.

### Strings resolved when they are shown

The accessors return a `String`, in the localization of the moment. SwiftUI, App Intents and widgets also take a `LocalizedStringResource`, whose text is looked up when it is shown. With `swift: { resource: true }`, the target adds `<name>Resources`, with the same functions returning one:

```swift
Text(L10nResources.Basket.total(amount: 12.5, when: .now))
```

A resource starts in the localization its accessor was called in, and gives the same text as the `String` accessor there. If whatever shows it sets another `locale`:

- **the message's text follows the new locale**, including the plural category of its first cardinal selector;
- **values stay as they were formatted at the call**: numbers, currencies, dates, lists and relative times keep the first localization's format;
- **choices the accessor makes stay as they were made**: `:string` selection, exact numbers, ordinals and any further plural. A choice only the new locale's translation asks for takes its default (`*`, or the category `other`). The first plural is one of them too when the message isn't translated into every language, because Foundation would choose by the new locale, whatever language its text is in.

So make a resource where it will be shown when you can, rather than keeping it across a change of language.

Foundation adds bidi isolates of its own around some values in a resource, such as an Arabic one shown in Japanese. They are invisible, and only matter if you compare the text.

The option changes the tables too: every message is passed the same arguments in every locale, each locale has an entry for every key another locale has, and regional variants have full tables, since Foundation doesn't look along a variant's chain.

### The time zone

A `:date`, `:time` or `:datetime` placeholder with a `timeZone` option uses that zone. That is an identifier, an offset such as `+09:00`, or `input` for the offset of the literal it shows. Any other uses the one `withTimeZone` set for the current task, then the config's [`timeZone`](authoring.md#the-time-zone), then the device's. With `timeZone` in the config, every device shows the project's zone, so leave it out of an app that should show each person their own time, or wrap its calls in `withTimeZone(.current)`.

## Output

| File                                                                   | Contents                                                                                |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `<table>.xcstrings`                                                    | Every resource in every locale, sorted, as Xcode writes catalogs                        |
| `<locale>.lproj/<table>.strings`, `<locale>.lproj/<table>.stringsdict` | The same resources as legacy tables, with `formats: ["strings"]`                        |
| `<name>.swift`                                                         | The typed accessors                                                                     |
| `<name>Resources.swift`                                                | The accessors that return a `LocalizedStringResource`, with `swift: { resource: true }` |
| `<name>Support.swift`                                                  | Lookup, the task-local localization, and Foundation formatting as `Intl` formats        |

Resources are keyed by message ID. A translation's state is `translated` when the locale has its own text and `needs_review` when it falls back to another locale's.

When a locale's entry holds text from another language or script — a `needs_review` fallback, or a `doNotTranslate` message — the accessor formats that text in the text's own locale: it picks the plural form by the text's plural rules (Foundation would pick it by the app's language), formats numbers and dates as that locale formats them, and the text runs in its own direction. English text served in `fr` says “0 items”, and in `ar` it runs left to right. Within a language, regional inheritance is unchanged: `en-AU` text inherited from `en-001` still dates as Australian, and a translation identical to its source still formats in its own locale.

A [regional variant](authoring.md#regional-variants) (config `variants`), such as `en-AU` over `en`, has only the resources it overrides, plus any it takes from a layer that isn't served; the accessors look the rest up in the localizations it inherits from. Foundation itself doesn't, so read the tables through the accessors. With `swift: false` or `swift: { resource: true }` every locale has the full table.

## How messages map

- **Plural selection on the first cardinal selector** (`:number`, `:integer`), unless its options set fraction or significant digits, is the resource's plural variation, so translators see one entry with `one`, `few`, `other` and so on. Exact keys (`0`) are separate resources, `<id>#count=0`.
- **Every other selector** (`:string`, a second plural, `select=ordinal`, `select=exact`) is decided in Swift, which picks between resources named after the keys (`<id>#gender=female`, `<id>#place:few`). So is a plural selector whose category depends on the fraction digits it shows (`minimumFractionDigits`, or significant digits), which Apple's plural rules can't read, and one on a `:percent`, which selects by the rounded percentage it shows (`0.0149` as `1`).
- **Plural categories the accessor decides** come from CLDR's rules, generated into `<name>Support.swift` for the project's locales (`category(_:ordinal:_:)`). They read the number's digits as its options show them, as `Intl.PluralRules` does: with `minimumFractionDigits=1`, `1` shows as `1.0` and is `other` in English, and an exact key `1.0` matches it. The rules are CLDR's as Node's ICU ships them, so they agree with the reference formatter.
- **Placeholders** are formatted in Swift with Foundation's format styles and `DateFormatter`, set up as the reference formatter sets up `Intl`, and passed to the resource as `%1$@`. Literal text and fallbacks are written into the resource. Locales whose code differs get a `switch` on the localization.
- **Lists** (`:l10n:list`) are `[String]` parameters, joined with CLDR's patterns, as Node's ICU ships them, written into the accessor for each locale. `ListFormatStyle` follows Apple's CLDR, which differs in some regions: `en-AU` gets a comma before "and". An item that runs the other way from the locale goes in a bidi isolate, as in the reference, unless `bidiIsolation` is `none`.
- **Dates and times** follow the device. Their fields, length, calendar and time zone are the message's, but Foundation orders and punctuates them by Apple's CLDR, which changes with the OS version, so that they read like the rest of the device. Their text can differ from the reference's: on macOS 15, a medium date and time in English are joined with "at" where `Intl` has a comma, and a full date in Arabic has a comma that `Intl` doesn't write. A survey of 69 locales found that about one text in eight differed, not counting spaces, and none showed a wrong date.
- **Relative times** (`:l10n:relativeTime`) use CLDR's patterns, as Node's ICU ships them, written into the accessor for each locale; the number in them is formatted by Foundation. `RelativeDateTimeFormatter` would do for whole numbers of most units, but it has no quarters and no fractions.

Linux CI checks the resources against the reference formatter, over the MessageFormat 2 conformance suite and plural-heavy messages (cardinal, ordinal, fractional and percentage) in seven locales; macOS CI compiles the catalog with `xcstringstool`, lints the tables with `plutil`, and runs `examples/ios`'s tests, which compare each accessor's Foundation output with the reference's in English (and `en-AU`), German, Arabic, Polish and Japanese.

## Limitations

Foundation can't do everything `Intl` does. The compiler reports each case as an `unsupported-feature` error for the message and locale, rather than emitting text that would differ from the reference:

- on a plural selector the accessor decides, `roundingPriority`, `trailingZeroDisplay` and options set by a variable;
- `roundingPriority`, `trailingZeroDisplay`, the `halfCeil`, `halfFloor` and `halfTrunc` rounding modes, and `useGrouping` of `always` or `min2`;
- units and calendars Foundation has no equivalent for;
- options other than `currency` and `timeZone` set by a variable;
- a list passed on to another function;
- any project's own function.

The first cardinal selector stays in the resource, where Apple's plural rules read an integer count: a fractional value of a plain `:number` selector, such as `1.5`, selects as `1`. Give the selector `minimumFractionDigits` to have the accessor decide it by its digits instead.
