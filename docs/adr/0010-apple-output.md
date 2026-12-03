# 0010. Apple output: plural resources, selection and formatting in Swift

- **Status:** Accepted
- **Date:** 2026-12-02

## Context

The Apple target emits resources Xcode understands and typed accessors (ADR 0004), and must give the same text as the reference formatter. Apple's resources can express one thing MessageFormat 2 selects on, a plural category, through a substitution's variations; they can't express `:string` selection, exact matches with plural fallbacks, more than one plural selector in a useful way, or MessageFormat's functions and their options. Flattening every selector into resource variations (as ADR 0008 rejected for the IR) would also give translators entries they can't read.

## Decision

- **The first cardinal selector is the resource's plural variation.** Translators see one entry per message (or per decision above it) with the locale's categories.
- **Every other decision is Swift.** The accessor partially evaluates the selection plan per locale: string keys become a `switch`, exact numeric keys an `if`, and categories of other plural selectors come from Apple's plural rules through a helper resource. Resource keys name the decisions on the way (`id#gender=female`).
- **Values are formatted in Swift** with Foundation's format styles and `DateFormatter`, from options resolved at build time as the reference resolves them, and passed as `%N$@` strings. Literals, fallbacks and bidi isolates are written into the resource text.
- **What Foundation can't match is an error, not a difference.** Targets get an optional `check` that reports, per message and locale, features their platform can't format as the reference does; the compiler reports them as `unsupported-feature`.
- **Equivalence is tested on both platforms:** on Linux by simulating lookup and plural selection over the emitted catalog against the reference formatter (conformance suite and plural-heavy locales), and on macOS by running the example package's XCTest expectations, generated from the reference.

## Consequences

- Xcode's catalog editor and TMS connectors see plural entries they understand; each branch of another selector is its own entry, with a generated key.
- Ordinal selection and fraction-dependent plural selection are unsupported until Foundation exposes those rules; `check` names them.
- A `LocalizedStringResource` variant, for strings resolved at display time, is follow-up work.
