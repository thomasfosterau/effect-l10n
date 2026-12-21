# @thomasfosterau/effect-l10n-web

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
