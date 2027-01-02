# Config

<!-- Generated from the config's schemas by docs/internal/reference.test.ts. Do not edit. -->

What `effect-l10n.config.ts` holds. `defineConfig` types it as you write it, and the compiler checks it again when it loads it: a mistake is a `ConfigError` that names the key. [Authoring](authoring.md) explains the keys at work, and [diagnostics](diagnostics.md) lists the codes `severities` takes.

## The project

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `sourceLocale` | `string` | required | The locale the catalogs are written in; one of `locales` |
| `locales` | `Array<string>` | required | The locales the app serves |
| `layers` | `Array<string>` | `[]` | Locales that hold text their variants share and aren't served themselves |
| `variants` | `Record<string, string>` | `{}` | Regional variants and their parents; a variant holds only what differs |
| `fallbacks` | `Record<string, Array<string>>` | `{}` | The locales to fall back along, for a locale whose CLDR parents aren't right |
| `pseudoLocales` | `Array<"en-XA" \| "ar-XB">` | `[]` | Pseudo-locales to generate, for development only |
| `catalogs` | `Array<string>` | required | Globs of the modules that export the messages, relative to the config |
| `outDir` | `string` | `"generated/l10n"` | Where the output goes, in a directory per target |
| `translations` | `object` | as below | Where the translations are; JSON files in `translations/` without it |
| `translations.format` | `"json" \| "xliff2"` | required | The translation files' format; `xliff2` isn't read yet |
| `translations.dir` | `string` | required | The directory they are in, relative to the config |
| `translations.modules` | `boolean` | `false` | Whether to load TypeScript translation modules too, which runs them |
| `exchange` | `Array<exchange Format>` | `[]` | The file formats `export` and `import` use beside flat JSON, such as `Xliff.xliff2()` |
| `functions` | `Array<MessageFunction>` | `[]` | The project's own MessageFormat functions |
| `targets` | `Array<target>` | `[]` | What to compile the messages to, such as `web({ … })` |
| `usedIn` | `Array<string>` | `[]` | Globs of the app's own code, for `validate` to find unused messages |
| `requiresReview` | `boolean` | `false` | Whether a person must review every translation before it ships |
| `timeZone` | `string` | none | The IANA time zone dates and times are in; without it, the host's |
| `severities` | `Record<string, "error" \| "warning" \| "off">` | `{}` | Severity overrides, by diagnostic code |
| `translator` | `Translator` | none | The service that `translate` drafts translations with |
| `instructions` | `string \| object` | none | Guidance for the translator, such as a glossary or a tone |
| `instructions.all` | `string` | none | Guidance for every locale |
| `instructions.locales` | `Record<string, string>` | none | Guidance for some locales, which follows `all` |

## The web target

What `web({ … })` takes. See [the web target](web.md).

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `strategy` | `Array<"url" \| "cookie" \| "header" \| "preferredLanguage" \| "localStorage" \| "globalVariable" \| "baseLocale" \| custom-<string>>` | `["cookie","globalVariable","preferredLanguage","baseLocale"]` | Where the runtime looks for the locale, in order |
| `cookie` | `object` | as below | The `cookie` strategy's settings |
| `cookie.name` | `string` | `"l10n-locale"` | The cookie's name |
| `cookie.maxAge` | `number` | `34560000` | How long it lasts, in seconds; 400 days, the most browsers keep, by default |
| `cookie.domain` | `string` | none | The domain it is for; without it, the page's host |
| `localStorageKey` | `string` | `"l10n-locale"` | The key the `localStorage` strategy keeps the locale under |
| `url` | `object` | as below | How the `url` strategy puts the locale in a URL |
| `url.mode` | `"prefix" \| "domain" \| "pattern"` | `"prefix"` | A path `prefix` (`/de/about`), a `domain` per locale, or `pattern`s |
| `url.prefixBaseLocale` | `boolean` | `false` | Whether the base locale has a prefix too |
| `url.domains` | `Record<string, string>` | none | Each locale's host, for `domain` mode |
| `url.pathnames` | `Record<string, Record<string, string>>` | `{}` | Localised paths, by canonical path and then locale, for `prefix` and `domain` mode |
| `url.patterns` | `Array<Record<string, string \| Record<string, string>>>` | `[]` | Routes for `pattern` mode: each a `pattern`, and that pathname `localized` by locale |
| `output` | `"js" \| "ts"` | `"js"` | `js` for `.js` with `.d.ts`, or `ts` for TypeScript message modules |
| `functions` | `Record<string, string>` | `{}` | JavaScript for the project's own functions, by MessageFormat name |
| `layout` | `"inline" \| "split" \| "perLocale"` | `"inline"` | Where a message's locales go: all in its module, one module per locale loaded on demand, or a tree per locale as well |
| `bidiIsolation` | `"default" \| "none"` | `"default"` | `default` wraps placeholders in Unicode isolates as the reference formatter does; `none` doesn't. A call's own option wins |

## The Apple target

What `apple({ … })` takes. See [the Apple target](apple.md).

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `formats` | `Array<"xcstrings" \| "strings">` | `["xcstrings"]` | `xcstrings` for a String Catalog, `strings` for `<locale>.lproj/<table>.strings` and `.stringsdict`, or both |
| `table` | `string` | `"Localizable"` | The table's name |
| `swift` | `false \| object` | as below | The accessors' settings; `false` emits no Swift |
| `swift.name` | `string` | `"L10n"` | The accessors' enum; the support code is `<name>Support` |
| `swift.bundle` | `"main" \| "module"` | `"main"` | The bundle the table is in: `main` for an app, `module` for a Swift package target |
| `swift.access` | `"public" \| "internal"` | `"public"` | The accessors' access level |
| `swift.resource` | `boolean` | `false` | Also emit accessors that return a `LocalizedStringResource` |
| `markup` | `"strip" \| "markdown"` | `"strip"` | `strip` drops markup; `markdown` writes `{#b}`, `{#i}`, `{#s}`, `{#code}` and `{#link href=…}` as Markdown for `AttributedString(markdown:)` |
| `bidiIsolation` | `"default" \| "none"` | `"default"` | `default` wraps placeholders in Unicode isolates as the reference formatter does; `none` doesn't |

## The Android target

What `android({ … })` takes. See [the Android target](android.md).

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `kotlin` | `false \| object` | required | The accessors' settings; `false` emits only resources |
| `kotlin.package` | `string` | required | The package the accessors are in |
| `kotlin.namespace` | `string` | none | The Gradle module's `namespace`, where its `R` is; `package` without it |
| `kotlin.name` | `string` | `"L10n"` | The accessors' object; the support code is `<name>Support` |
| `kotlin.access` | `"public" \| "internal"` | `"public"` | The accessors' visibility |
| `kotlin.compose` | `boolean` | `false` | Also emit `@Composable` variants, which need Compose UI 1.9 or later |
| `file` | `string` | `"strings"` | The resource files' name, for a module that has a `strings.xml` of its own |
| `prefix` | `string` | `""` | What every resource name starts with, for a module with a `resourcePrefix` |
| `markup` | `"strip" \| "html"` | `"strip"` | `strip` drops markup; `html` writes it as HTML for `Html.fromHtml` |
| `bidiIsolation` | `"default" \| "none"` | `"default"` | `default` wraps placeholders in Unicode isolates as the reference formatter does; `none` doesn't |

## The Compose Multiplatform target

What `compose({ … })` takes. See [the Compose Multiplatform target](compose.md).

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `kotlin` | `false \| object` | required | The accessors' settings; `false` emits only resources |
| `kotlin.package` | `string` | required | The package the accessors are in |
| `kotlin.resources` | `string` | required | The package of the generated `Res` class, as `packageOfResClass` sets it |
| `kotlin.name` | `string` | `"L10n"` | The accessors' object; the code they share has names that start with it |
| `kotlin.access` | `"public" \| "internal"` | `"public"` | The accessors' visibility |
| `file` | `string` | `"strings"` | The resource files' name, for a module that has a `strings.xml` of its own |
| `prefix` | `string` | `""` | What every resource name starts with |
| `bidiIsolation` | `"default" \| "none"` | `"default"` | `default` wraps placeholders in Unicode isolates as the reference formatter does; `none` doesn't |
