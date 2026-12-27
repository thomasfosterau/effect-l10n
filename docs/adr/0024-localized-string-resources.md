# 0024. `LocalizedStringResource` accessors

- **Status:** Accepted
- **Date:** 2026-12-27

## Context

SwiftUI, App Intents and widgets take a `LocalizedStringResource`, which is looked up when it is shown, in the locale of whatever shows it. The Apple target formats values and decides most selectors in Swift, when the accessor is called ([ADR 0010](0010-apple-output.md)), so only the lookup and the resource's own plural variation can wait.

Two things break if the tables are left as they are. Translations order their arguments differently, and each locale's resource numbers its own, so a resource made in English and shown in Japanese would swap its amount and its date. And locales decide different selectors, so the key chosen in one may not exist in another.

## Decision

- **`swift: { resource: true }` adds accessors for every message**, off by default, in an enum of their own (`<name>Resources`). An overload by return type would make `Text(L10n.greeting(name:))` ambiguous. Offering only the messages with nothing to format or decide in Swift was rejected: adding a placeholder's format would remove a message's accessor.
- **Values and choices are fixed at the call.** A resource shown in another locale has that locale's text around the first locale's values. The documentation says so.
- **With the option on, the tables are shared across locales.** Every resource of a message is passed the same arguments, those of all its translations in one order, and each locale has an entry for every key any locale has: the one its own decisions lead to, a selector they leave open taking its default.
- **Regional variants have full tables with the option on**, since Foundation doesn't look along a variant's chain ([ADR 0015](0015-regional-variants.md)).

## Consequences

- Without the option the output is unchanged.
- With it, catalogs have more entries where translations decide different selectors, and accessors format a value even in a locale whose text leaves it out.
