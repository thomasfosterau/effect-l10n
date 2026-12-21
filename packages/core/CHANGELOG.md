# @thomasfosterau/effect-l10n

## 0.1.1

### Patch Changes

- fa7f272: Cache locale negotiation and plural-rule lookups, and keep best-fit negotiation within the requested script.
- 94aa3f6: Require explicit opt-in before executing TypeScript translation modules, warn when disabled modules are skipped, and add an init flag for the opt-in.
- 7db6374: Fail visibly when watch mode loses its file watcher, and synchronize watch-mode tests with watcher readiness instead of wall-clock sleeps.
- 9a118fc: Reject unsafe paths from previous compiler manifests before removing files, and cache locale directions and message validation in the reference formatter.
- a204c78: Correct likely-script locale fallbacks, align percent selection with formatted digits, preserve input offsets for date/time formatting, and make the SSR example buildable.

## 0.1.0

### Minor Changes

- 3aaf67f: First release: the MessageFormat 2 engine, the authoring API, the compiler, machine translation through the `Translator` seam and the `effect-l10n` CLI; the web target; and the Svelte adapter.

### Patch Changes

- a7210dc: Trigger the first OIDC trusted-publishing release of `@thomasfosterau/effect-l10n` through the Release workflow.
