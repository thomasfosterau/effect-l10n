# @thomasfosterau/effect-l10n-web

## 0.2.0

### Minor Changes

- 128b89e: The web runtime exports `localeDirection`, and its middleware passes `dir`. The Svelte adapter fills `%effect-l10n.dir%` in `app.html`, and keeps `lang` and `dir` on `<html>` in step with the locale. Pass `document: false` to `provide` to turn that off.

### Patch Changes

- 41340cf: Publish the built `dist/`. The 0.1.0 and 0.1.1 tarballs of these packages held only their README and licence, because the release built core alone.
- 53ec2e9: The `url` strategy's pattern mode fails with a clear error where the `URLPattern` global is missing.
- Updated dependencies [7818b1c]
- Updated dependencies [517fe03]
- Updated dependencies [8ec2aa3]
- Updated dependencies [128b89e]
- Updated dependencies [2ffdee0]
  - @thomasfosterau/effect-l10n@0.2.0

## 0.1.1

### Patch Changes

- bfcd573: Validate cookie names, domains, and max age when decoding web target options.
- a204c78: Correct likely-script locale fallbacks, align percent selection with formatted digits, preserve input offsets for date/time formatting, and make the SSR example buildable.
- f8c2919: The web target takes a `bidiIsolation` option, `default` or `none`: what a message call that doesn't pass `bidiIsolation` gets. `none` leaves placeholders without Unicode isolates, for an app whose locales and parameters are all left to right; a call's own option still wins. The default is unchanged, and so is its output.
- Updated dependencies [fa7f272]
- Updated dependencies [94aa3f6]
- Updated dependencies [7db6374]
- Updated dependencies [9a118fc]
- Updated dependencies [a204c78]
  - @thomasfosterau/effect-l10n@0.1.1

## 0.1.0

### Minor Changes

- 3aaf67f: First release: the MessageFormat 2 engine, the authoring API, the compiler, machine translation through the `Translator` seam and the `effect-l10n` CLI; the web target; and the Svelte adapter.

### Patch Changes

- e356cf2: Treat a malformed locale cookie as absent instead of letting `decodeURIComponent` throw `URIError`.
- Updated dependencies [3aaf67f]
- Updated dependencies [a7210dc]
  - @thomasfosterau/effect-l10n@0.1.0
