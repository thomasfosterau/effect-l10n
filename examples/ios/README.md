# iOS and macOS with the Apple target

A Swift package whose messages come from [`messages.json`](messages.json), in English, German, Arabic, Polish and Japanese, with `en-AU` as a regional variant that overrides one of them:

- `Sources/Messages`: the String Catalog (`Localizable.xcstrings`) and its typed accessors, `L10n`.
- `Sources/LegacyMessages`: the same messages as `.strings` and `.stringsdict` tables, with `LegacyL10n`.
- `Sources/DeferredMessages`: the catalog again with `swift.resource` on, so `DeferredL10nResources` returns each message as a `LocalizedStringResource`.
- `Sources/BasketUI`: a SwiftUI view that reads them.
- `Tests/MessagesTests`: XCTest checks of every accessor, in every localization, against what the reference MessageFormat formatter gives for the same values.

Everything under `Sources/Messages`, `Sources/LegacyMessages`, `Sources/DeferredMessages` and `Tests/MessagesTests/Generated` is generated. It is regenerated, along with the expectations, by the Apple target's own tests, which also fail when it is out of date:

```sh
cd packages/apple
vp test run -u src/Example.test.ts
```

On a Mac, with Xcode 16.4 or later (CI tests 16.4):

```sh
cd examples/ios
xcodebuild test -scheme Example-Package -destination platform=macOS
```

Use Xcode or `xcodebuild` rather than `swift test`: SwiftPM on the command line copies a String Catalog into the bundle without compiling it, so its strings aren't found.

An app compiles its messages with a config instead; see [the Apple target guide](../../docs/apple.md).
