# @thomasfosterau/effect-l10n

## 0.2.0

### Minor Changes

- 517fe03: Mf.select no longer needs `other` when every key of a literal schema has a case. The last case is then the catch-all.
- 128b89e: The web runtime exports `localeDirection`, and its middleware passes `dir`. The Svelte adapter fills `%effect-l10n.dir%` in `app.html`, and keeps `lang` and `dir` on `<html>` in step with the locale. Pass `document: false` to `provide` to turn that off.
- 2ffdee0: Translations for a locale the config doesn't list are an `unknown-locale` error, and a second translation of a message is a `duplicate-translation` warning. Findings about a message translated twice name the file that is used. A project with a stray locale file now fails `validate` until the file is removed or the finding's severity is lowered.

### Patch Changes

- 7818b1c: `effect-l10n --version` prints the package's version instead of 0.0.0.
- 8ec2aa3: `Locale.fallbackChain` and `Locale.parentOf` no longer throw for a locale with extensions: its parent is the locale without them.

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
