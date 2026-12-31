# 0029. Exchange formats are values in the config, and XLIFF 2 is one

- **Status:** Accepted
- **Date:** 2026-12-31
- **Issue:** [#53](https://github.com/thomasfosterau/effect-l10n/issues/53)

## Context

Flat JSON carries a text and nothing else: no source beside it, no note for the translator, no state, and placeholders that a tool sees as plain text. XLIFF 2 has a place for each, and most translation tools read it. It needs an XML parser, so by [ADR 0007](0007-single-core-package.md) it can't be in the core, while `export` and `import` are.

Three things about XLIFF 2 needed a decision:

- **How to write MessageFormat 2 in it.** As text, a translator can break a placeholder and the tool can't check it. As inline codes, the tool protects them.
- **How to write variants.** A segment per variant lets a translator see one sentence at a time, and memory match it. XLIFF 2.2 adds a module for this (Plural, Gender and Select), but its `pgs:case` attribute goes on `<segment>`, where neither the 2.0 nor the 2.2 schema allows an attribute from another namespace, and few tools read 2.2.
- **Which plural categories a file has.** Those of the source language are wrong for the target: a translator from English into Polish has nowhere to put `few` and `many`.

## Decision

**Formats are values in the config.** `exchange: [xliff2()]` lists them, as `targets` lists targets. The core's `Exchange` module defines a `Format`: a name, its files' extensions, and a function each to write and to read a `Document`. The path given to `export` or `import` chooses one by its extension; `.json` is flat JSON. The core does all that isn't about a file format, so another format is only an encoding.

**A message is taken apart in the core.** A `Unit` has a `Case` per variant, whose source and translation are patterns. Its cases are the source's variants with each plural selector spread over the _target_ language's categories, together with those the translation already has. `Unit.structure` holds the rest of the translation, its declarations and selectors, so that putting it back together gives the same message.

**XLIFF is version 2.0**, in `@thomasfosterau/effect-l10n-interchange`:

- a `<unit>` per message and a `<segment>` per case, whose `id` is the variant's keys (`one`, or `one.other` for two selectors), with `canResegment="no"`;
- expressions and standalone markup as `<ph>`, paired markup as `<pc>`, and markup without its other half as an isolated `<sc>` or `<ec>`, each with its MessageFormat 2 text in `<originalData>`;
- the source message, the structure and whether the translation is stale in the metadata module, which tools keep;
- the description, context, longest length and what each case is for as notes.

**States** are XLIFF's own: `translated`, `reviewed` and `final`. A `new` or stale translation has no `state` attribute, which XLIFF reads as `initial`. So a `state` that comes back was set by somebody, and a tool without states gives `--state`.

**An import never loses a state.** The same text keeps its state, unless the file's is further on. For a translation that was exported stale, any state but `initial` says that it still fits, so it is recorded as made from the source in the file. A translation whose source changed again since the export is stale after the import.

## Consequences

- A translator works in the target language's plural forms, with placeholders their tool protects, and what they finish comes back finished.
- The tests validate the output against the XLIFF 2 schemas. Okapi 1.48 opened, translated and merged the files without loss.
- A unit without its metadata can't be imported, as nothing else says what text was translated.
- If a later schema allows `pgs:case`, 2.2 can be written beside the segment IDs without changing how files are read.
- Translations can't be stored in XLIFF: `translations.format: "xliff2"` is still not read.
