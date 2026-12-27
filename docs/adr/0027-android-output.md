# 0027. Android output: plural resources, selection and formatting in Kotlin

- **Status:** Accepted
- **Date:** 2026-12-27

## Context

The Android target emits string resources and typed accessors (ADR 0004), and must give the same text as the reference formatter. Android's resources can express one thing MessageFormat 2 selects on, a plural category, through `<plurals>`. The platform's way to read one, `getQuantityString`, takes an `Int`, so it can't tell `1` from `1.0`, and chooses the category by the rules of the device's first language, even when the resources it found are in another. Resources fall back one by one, so an incomplete table mixes languages.

The Apple target (ADR 0010) has the same shape of problem, and had already solved most of it.

## Decision

- **The lowering is shared.** What decides which resources a message becomes, which selectors the accessor decides, plural rules, list and relative-time patterns, and which features a formatter can't match moves from the Apple package to the core, as the internal module `compiler/internal/native`. Each target keeps its own resource format, naming, language and formatting calls.
- **One cardinal selector is a `<plurals>`; every other decision is Kotlin,** between resources named after the keys (`<id>__gender_female`).
- **The accessor always chooses the plural category,** from CLDR's rules generated for the project's locales, in the localization the resources came from. A marker resource in each table says which that is. It asks Android for a quantity that has the category under the device's rules; where those rules lack it, it reads the item by its place, which a second marker resource gives, because the order of a compiled `<plurals>` isn't documented.
- **Values are formatted in Kotlin** with `android.icu` and passed as `%N$s` strings.
- **Every table is complete,** regional variants' included, and `<plurals>` list all of their locale's categories.
- **`kotlin` is a required option.** Its package can't be guessed, and `false` says that the app makes the choices itself.
- **What Android's ICU can't match is an error,** through the target's `check`. Differences between the CLDR versions Android ships are documented instead.
- **Equivalence is tested twice:** by simulating lookup over the emitted resources against the reference formatter, and by the example app's Robolectric tests, whose expectations are generated from the reference.

## Consequences

- A fix to selection or plural rules reaches both native targets, and a change to the shared module runs both platforms' workflows.
- Translators see plural entries they understand; each branch of another selector is its own entry, with a generated key.
- Code that reads a `<plurals>` without the accessors gets Android's own choice, which can be wrong for fractions or on a device in another language.
- Tables repeat inherited text, which costs size in projects with many regional variants.
- Robolectric runs the platform's Java code and ICU, not a device; nothing here runs on an emulator.
