# @thomasfosterau/effect-l10n-svelte

## 0.2.0

### Minor Changes

- 128b89e: The web runtime exports `localeDirection`, and its middleware passes `dir`. The Svelte adapter fills `%effect-l10n.dir%` in `app.html`, and keeps `lang` and `dir` on `<html>` in step with the locale. Pass `document: false` to `provide` to turn that off.

### Patch Changes

- 41340cf: Publish the built `dist/`. The 0.1.0 and 0.1.1 tarballs of these packages held only their README and licence, because the release built core alone.
- Updated dependencies [7818b1c]
- Updated dependencies [517fe03]
- Updated dependencies [8ec2aa3]
- Updated dependencies [128b89e]
- Updated dependencies [2ffdee0]
  - @thomasfosterau/effect-l10n@0.2.0

## 0.1.1

### Patch Changes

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

- Updated dependencies [3aaf67f]
- Updated dependencies [a7210dc]
  - @thomasfosterau/effect-l10n@0.1.0
