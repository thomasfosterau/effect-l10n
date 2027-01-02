# @thomasfosterau/effect-l10n-svelte

## 0.3.0

### Minor Changes

- 061a8d2: Helpers for testing components that use messages. `inLocale`, in `@thomasfosterau/effect-l10n-svelte/Testing`, renders a component in a locale without a root layout, a cookie or a URL. `withLocale`, `overwriteLocale` and `withoutIsolates` in `@thomasfosterau/effect-l10n/adapter/Testing` work with any framework. The generated runtime's `overwriteGetLocale` and `overwriteSetLocale` now return a function that puts back what they replaced.
- 551d689: The config takes `timeZone`, the zone of dates and times whose placeholder doesn't name one, so a server and a browser render the same text. On the web it can also be set per request, with `middleware(request, resolve, { timeZone })` or `withTimeZone`, and per page, with `setTimeZone`. The reference formatter takes a `timeZone` too, and now reads a literal without an offset as UTC under `timeZone=input`, as the web target does. Without any of these, output is unchanged.
- cc9cf8a: Messages and URL helpers called in a Svelte template, such as `{m.title()}` and `localizeHref("/about")`, now update when the locale changes, with no `locale` option. `LocaleStore.install` accepts the getter the runtime reads, so other adapters can do the same.
  
  With `layout: "split"`, changing the locale through the adapter waits for `loadLocale` and keeps the current locale on screen until then. `LocaleStore` has a `loading` store, and `onLoadError` handles a load that fails.

### Patch Changes

- Updated dependencies [31fb4d6]
- Updated dependencies [863185d]
- Updated dependencies [b165be9]
- Updated dependencies [3518947]
- Updated dependencies [3999f81]
- Updated dependencies [f56d5d6]
- Updated dependencies [2e5618b]
- Updated dependencies [2afe485]
- Updated dependencies [1f51261]
- Updated dependencies [f72fb12]
- Updated dependencies [857cb68]
- Updated dependencies [b897ebf]
- Updated dependencies [c0c5a82]
- Updated dependencies [12b8bce]
- Updated dependencies [92a1a3b]
- Updated dependencies [31fb4d6]
- Updated dependencies [b113054]
- Updated dependencies [6fd70e3]
- Updated dependencies [b8fc14e]
- Updated dependencies [3c03b39]
- Updated dependencies [5b9256f]
- Updated dependencies [061a8d2]
- Updated dependencies [551d689]
- Updated dependencies [cc9cf8a]
- Updated dependencies [a876d8d]
- Updated dependencies [58341f1]
- Updated dependencies [a1cc617]
- Updated dependencies [64bdcb9]
- Updated dependencies [c21a1a1]
- Updated dependencies [c217448]
- Updated dependencies [3ee226b]
  - @thomasfosterau/effect-l10n@0.3.0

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
