# @thomasfosterau/effect-l10n-web

## 0.3.0

### Minor Changes

- 1f51261: `:l10n:list` puts each item that runs the other way from the locale in a bidi isolate, so that Latin names in an Arabic list, or Arabic names in an English one, display in the locale's order. **The formatted string changes for those lists**: it has invisible isolate characters around such items, and a right-to-left mark at the start in a right-to-left locale. A list whose items all run the locale's way is unchanged, as is every list formatted with `bidiIsolation: "none"`. In `.parts()`, a list's own parts include them, as type `bidiIsolation`. A function's `FunctionContext` has a new `bidiIsolation` field that says which was asked for.
- 92a1a3b: The web target's `Part` type lists every type a placeholder's part can have: `l10n:list`, `l10n:relativeTime` and the project's own `functions` as well as `string`, `number` and `datetime`. An exhaustive `switch` on `part.type` now has to handle them. An adapter's `Part` has `type: string` for a placeholder, so tell its parts apart by `kind` and `source`.
- 061a8d2: Helpers for testing components that use messages. `inLocale`, in `@thomasfosterau/effect-l10n-svelte/Testing`, renders a component in a locale without a root layout, a cookie or a URL. `withLocale`, `overwriteLocale` and `withoutIsolates` in `@thomasfosterau/effect-l10n/adapter/Testing` work with any framework. The generated runtime's `overwriteGetLocale` and `overwriteSetLocale` now return a function that puts back what they replaced.
- 551d689: The config takes `timeZone`, the zone of dates and times whose placeholder doesn't name one, so a server and a browser render the same text. On the web it can also be set per request, with `middleware(request, resolve, { timeZone })` or `withTimeZone`, and per page, with `setTimeZone`. The reference formatter takes a `timeZone` too, and now reads a literal without an offset as UTC under `timeZone=input`, as the web target does. Without any of these, output is unchanged.
- c21a1a1: `usedIn` in the config lists the app's own code, as globs, and `validate` then warns of each message that nothing in it uses (`unused-message`). A custom target says what its code calls a message with `accessors`.
- 325343b: The web target's output has a `package.json` that marks it as ES modules with no side effects, so a bundler puts each message in the chunks of the pages that import it instead of one shared chunk. The `split` layout is marked as ES modules only.

### Patch Changes

- 7285c37: Text inherited from another language or script now formats in that text's locale on the web — plurals, numbers, dates and direction — in the inline, split and per-locale layouts. English text served in `fr` selects English plurals, and in `ar` it runs left to right. Regional inheritance is unchanged: `en-AU` text inherited from `en-001` still formats as Australian, and a translation identical to its source still formats in its own locale.
- b165be9: The config's and the web target's option schemas describe each key, for tools that read them.
- 3c03b39: Spell out the one-letter parameter names in the declarations and doc comments, so an editor shows what each argument is. Behaviour is unchanged.
- 1987416: The runtime the web target emits (`internal.js`, `runtime.js` and `server.js`) is now type-checked and linted source, and the declarations beside it are generated from it, so they can no longer differ from the code.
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
