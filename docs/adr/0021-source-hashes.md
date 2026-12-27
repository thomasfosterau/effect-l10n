# 0021. Source hashes are versioned, and made from the parsed message

- **Status:** Accepted
- **Date:** 2026-12-27

## Context

A translation records a `sourceHash` of the text it was made from, to tell when that text changes. Up to 0.2.0 it was Effect's 32-bit `Hash.string` of the raw text. Changing the spacing in a placeholder made every translation stale, and a machine translator drafted them again. Changing a message's `context`, which can change the right wording, made none stale. And the hashes are kept in files, while the algorithm was Effect's to change.

Options considered for the algorithm: truncated SHA-256, which JavaScript offers only asynchronously without a dependency or a copy of it, while validation is synchronous; and 64-bit FNV-1a, which is published, takes a few lines and is wide enough to tell edits of one message apart. Nothing here depends on a hash that is hard to forge.

Options considered for the context: one hash of the text and context together, which can't say which changed; and a field of its own.

## Decision

A hash is a version, a colon and a digest. Version `1` is the 64-bit FNV-1a of a UTF-8 string, as 16 lowercase hexadecimal digits: `1:289105773a0f71de` for the message `Hi`.

- `sourceHash` is of the message's [data model](https://github.com/unicode-org/message-format-wg/tree/main/spec/data-model) as JSON, with each object's keys sorted by UTF-16 code unit, no spaces, no `span`s, and `options`, `attributes` and `declarations` present when empty: `{"declarations":[],"pattern":["Hi"],"type":"message"}`. Text that doesn't parse is hashed as it is.
- `contextHash` is of the message's `context` as it is, or of the empty string when it has none.
- A `stale-translation` finding says whether the `text`, the `context` or both changed. A translation without one of the hashes counts as current for that part. `description` isn't tracked.
- A hash without a version is one from 0.2.0 or earlier, and is compared by the old rule. When it is current, loading the project gives it in version `1`, so that saving the translation updates its file. One that isn't is stale, as before.
- Any change to what is hashed, or how, takes a new version and keeps a rule for reading the old.

## Consequences

- Rewriting a message in another style, or as an `Mf` builder, no longer invalidates its translations. Reordering a function's options doesn't either.
- 0.2.0 reads a version `1` hash as stale, so everyone who works on a project's files should upgrade together.
- Files change gradually, as translations are saved. The old rule still depends on Effect's `Hash.string`; a test holds two known values, so a change to it fails here first.
- Only drafts record a `contextHash` at present. A person's translation gets one when someone adds it.
