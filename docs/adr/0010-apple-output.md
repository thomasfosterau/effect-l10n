# 0010. Apple output: plural resources, selection and formatting in Swift

- **Status:** Accepted
- **Date:** 2026-12-02

## Context

The Apple target emits resources Xcode understands and typed accessors (ADR 0004), and must give the same text as the reference formatter. Apple's resources can express one thing MessageFormat 2 selects on, a plural category, through a substitution's variations; they can't express `:string` selection, exact matches with plural fallbacks, more than one plural selector in a useful way, or MessageFormat's functions and their options. Flattening every selector into resource variations (as ADR 0008 rejected for the IR) would also give translators entries they can't read.

## Decision

- **The first cardinal selector is the resource's plural variation,** unless its category depends on the fraction digits it shows. Translators see one entry per message (or per decision above it) with the locale's categories.
- **Every other decision is Swift.** The accessor partially evaluates the selection plan per locale: string keys become a `switch`, exact numeric keys an `if`, and categories of other plural selectors, of ordinal selectors and of selectors whose category depends on the fraction digits they show come from CLDR's rules, generated into the support Swift per locale and read from the digits the selector's options show, as `Intl.PluralRules` reads them. Resource keys name the decisions on the way (`id#gender=female`).
- **Values are formatted in Swift** with Foundation's format styles and `DateFormatter`, from options resolved at build time as the reference resolves them, and passed as `%N$@` strings. Literals, fallbacks and bidi isolates are written into the resource text.
- **What Foundation can't match is an error, not a difference.** Targets get an optional `check` that reports, per message and locale, features their platform can't format as the reference does; the compiler reports them as `unsupported-feature`.
- **Equivalence is tested on both platforms:** on Linux by simulating lookup and plural selection over the emitted catalog against the reference formatter (conformance suite and plural-heavy locales), and on macOS by running the example package's XCTest expectations, generated from the reference.

## Consequences

- Xcode's catalog editor and TMS connectors see plural entries they understand; each branch of another selector is its own entry, with a generated key.
- Ordinal and fraction-dependent plural selection are decided in the accessor, so their branches are separate entries (`id#place:few`) rather than plural variations.
- The accessor's rules are a copy of CLDR's (cldr-core, pinned to the CLDR of Node's ICU), not Apple's: they can differ from Apple's resource variations only where Apple's CLDR differs, and they follow the reference formatter.
- A `LocalizedStringResource` accessor can defer only the resource, not what Swift formats or decides ([ADR 0024](0024-localized-string-resources.md)).
