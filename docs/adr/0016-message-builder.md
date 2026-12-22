# 0016. A typed builder for messages, beside MF2 strings

- **Status:** Accepted
- **Date:** 2026-12-10
- **Issue:** [#164](https://github.com/thomasfosterau/effect-l10n/issues/164)

## Context

Source messages are MF2 strings in `Message.make("…")`. Their parameters' types are inferred from the string, but the string gives no completion for functions or options, can't share a fragment (a price, a plural phrase) between messages, and makes the author hoist every selector into MF2's single top-level `.match` by hand, writing out each combination of keys.

A builder could instead produce its own model and lowering, but then targets, validation and the interchange formats would need a second input, and translators would no longer see MF2.

## Decision

The `Mf` module builds MF2 with typed values and lowers to the existing data model, so its output is an ordinary `Message` whose `source` is the MF2 a person would write.

- **Parameters are values.** `Mf.param(name, schema?)` is a bare placeholder; `Mf.integer(name)`, `Mf.currency(name, { currency: "EUR" })` and the rest call the default functions, and `Mf.call(fn)` any `MessageFunction`. Options are typed by the function's own option schemas, which `MessageFunction` now carries as a phantom type. An option's value may be a variable.
- **Patterns are tagged templates** (`` Mf.t`…` ``, `` Mf.message`…` ``) over text, numbers and fragments. A fragment's parameter types are the intersection of its parts'.
- **Selection nests anywhere.** `Mf.plural`, `Mf.ordinal` and `Mf.select` may appear at any depth, including inside markup and inside each other. Lowering declares each selected variable once with `.input`, matches on all of them in order of first use, and writes a variant for every combination of their keys plus `*`. A variable selected on with two different annotations throws `ConflictingSelector`. Placeholders whose annotation equals their variable's `.input` are written bare. `Mf.select` may leave out `other` when every key of the variable's literal schema has a case; since MF2 needs a catch-all variant, the last case given is then written as `*`.
- **Metadata pipes.** Messages are `Pipeable`, and `Message.annotate` sets translator notes on any message, keeping its parameters' type.
- **Strings stay first-class.** `Message.make` is unchanged, and the builder is one way to write its input.

## Consequences

- Nothing downstream changes: the compiler, every target, validation, translation files and the web output see MF2 as before, and the builder adds no bundle or runtime cost (ADR 0003).
- Nested selection is written where it reads naturally, at the cost of a product of variants in the source: two plural selectors over Arabic's six categories give 36 variants. The compiler's plans (ADR 0008) grow with those variants. Pruning rows that equal a more general row is a possible follow-up; it must respect MF2's key preference, where an exact key and a category can both match.
- Typed TypeScript translations (#154) can take builder fragments as values: `Mf.toSource` gives a fragment's MF2 for `Translation.forLocale` today.
- `.local` declarations aren't built; a message that needs one is still written as a string.
