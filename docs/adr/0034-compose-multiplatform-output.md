# 0034. Compose Multiplatform output: a target of its own, with formats read at build time

- **Status:** Accepted
- **Date:** 2027-01-02

## Context

Compose Multiplatform reads string tables much like Android's from `composeResources`, and runs on Android, iOS, the desktop and the web. Its resource library is smaller than Android's: it takes an element's text almost as written, chooses a plural by the device's language and an `Int`, and can't be asked for a category. Common Kotlin has no number, date or plural formatting, and each platform's own formatter has different data and features.

## Decision

- **It is a second target, `compose`, in the Android package.** It shares the lowering, the table writer and the code that turns a message into Kotlin; no dependency or package is added. An option of the `android` target would have had to change most of what the others mean.
- **The accessors format from patterns read from `Intl` when the code is generated.** Each format a project uses is written once for each of its locales: the text around a number by sign and plural category, separators and digits, and a date's fields and names. Generated common code rounds the number and fills the pattern. There is no `expect`/`actual` and no platform formatter.
- **With accessors, every plural category is a string.** `kotlin: false` keeps `<plurals>`.
- **A marker resource names the table's localization,** as for Android, so text, plural rules and formats agree.
- **Locales with a script also get tables without one,** for devices that don't report it. Compose matches a region exactly, which is documented rather than worked around.
- **What needs data that only exists at run time is an error:** a variable currency, a time zone's name, and calendars that aren't the Gregorian one with another year.
- **Equivalence is tested on the platforms.** Expectations generated from the reference formatter run in `commonTest`, on the JVM and an iOS simulator.

## Consequences

- The same value is the same text on every platform, and the only differences from the reference are bugs.
- A new CLDR version reaches an app when it is next compiled, not when the system updates.
- The output grows with the number of formats times locales. Each format's data is only made when it is first used.
- Apps need kotlinx-datetime if they show dates.
