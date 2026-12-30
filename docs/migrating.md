# Moving from another library

`effect-l10n migrate` converts the message files of a Paraglide, formatjs or i18next project, translations included. The calls in your code are yours to change; this page has what each one becomes.

## Convert the messages

In the project's directory:

```sh
vp add -D @thomasfosterau/effect-l10n @thomasfosterau/effect-l10n-web effect
vp exec effect-l10n init --locales en,de
rm src/app.messages.ts # the sample catalog
vp exec effect-l10n migrate --from paraglide 'messages/{locale}.json' # or formatjs, or i18next
vp exec effect-l10n validate
```

The source locale's messages become one catalog, `src/migrated.messages.ts`, which you can split up and move as you like, so long as each message keeps its ID. The other languages become `translations/<locale>.json`. It lists what it couldn't convert, and [Interchange](interchange.md#another-librarys-files) says why each kind isn't.

The app can use both libraries while you move the calls over, a page at a time.

## Names

A message's function is named after its ID, each part in camel case and joined by `_`:

| Key in the old files   | Message ID             | Function                |
| ---------------------- | ---------------------- | ----------------------- |
| `greeting`             | `greeting`             | `m.greeting`            |
| `nav_about`            | `nav_about`            | `m.navAbout`            |
| `checkout.total-price` | `checkout.total_price` | `m.checkout_totalPrice` |

Because messages are functions, a key built at run time (``t(`status.${state}`)``) has no direct equivalent. Make it one message that [selects on the state](messageformat.md#choosing-by-a-word), which also lets a translator see all its texts together.

## From Paraglide

The two are close: a function per message, a generated runtime, and the same strategies under the same names.

| Paraglide                                     | effect-l10n                                                                             |
| --------------------------------------------- | --------------------------------------------------------------------------------------- |
| `import { m } from "./paraglide/messages.js"` | `import * as m from "./generated/l10n/web/messages.js"`                                 |
| `m.nav_about({ name })`                       | `m.navAbout({ name })`                                                                  |
| `m.nav_about({ name }, { locale: "de" })`     | `m.navAbout({ name }, { locale: "de" })`                                                |
| `getLocale`, `setLocale`, `localizeHref`, …   | The same, from `./generated/l10n/web/runtime.js`                                        |
| `paraglideMiddleware(request, resolve)`       | `middleware(request, resolve)`, from `./generated/l10n/web/server.js`                   |
| `paraglideVitePlugin({ … })`                  | [`effectL10n()`](vite.md), with the options in [`web({ … })`](config.md#the-web-target) |
| `urlPatterns`                                 | [`url: { mode: "pattern", patterns }`](web.md#urls)                                     |

Paraglide keeps a visitor's language under `PARAGLIDE_LOCALE`. Use that name, or everyone goes back to the default once:

<!-- sample
import { web } from "@thomasfosterau/effect-l10n-web/WebTarget";
-->

```ts
web({
  strategy: ["cookie", "preferredLanguage", "baseLocale"],
  cookie: { name: "PARAGLIDE_LOCALE" },
  localStorageKey: "PARAGLIDE_LOCALE",
});
```

## From formatjs (react-intl)

| formatjs                                                       | effect-l10n                                                      |
| -------------------------------------------------------------- | ---------------------------------------------------------------- |
| `intl.formatMessage({ id: "greeting" }, { name })`             | `m.greeting({ name })`                                           |
| `<FormattedMessage id="greeting" values={{ name }} />`         | `{m.greeting({ name })}`                                         |
| `values={{ b: (chunks) => <b>{chunks}</b> }}`                  | [`m.greeting.parts({ name })`](web.md#rich-text)                 |
| `intl.formatNumber(n)`, `intl.formatDate(d)` inside a sentence | A [function in the message](messageformat.md#formatting-a-value) |
| `<IntlProvider locale messages>`                               | None: the runtime has the locale, and each message its text      |
| `defineMessages`, `formatjs extract`                           | `Message.make` in a catalog                                      |

Messages in ICU MessageFormat 1 are converted to MessageFormat 2. A plural in the middle of a sentence becomes whole sentences, one for each form ([the rules](interchange.md#icu-messageformat-1)). `#` becomes the variable itself.

React has no adapter yet, so a component doesn't render again by itself when the locale changes. `setLocale` reloads the page unless you tell it not to, which is enough for most apps; to switch without a reload, render again from [`onLocaleChange`](web.md#the-current-locale).

## From i18next

| i18next                            | effect-l10n                                                                                       |
| ---------------------------------- | ------------------------------------------------------------------------------------------------- |
| `t("cart.items", { count })`       | `m.cart_items({ count })`                                                                         |
| `t("friend", { context: "male" })` | `m.friend({ context: "male" })`, if you name the contexts to `migrate`                            |
| `t("save", "Save")`                | `m.save()`: a message always has a text                                                           |
| `<Trans i18nKey="terms">…</Trans>` | Rewrite its tags as [markup](messageformat.md#markup), then [`m.terms.parts()`](web.md#rich-text) |
| `i18n.changeLanguage("de")`        | `setLocale("de")`                                                                                 |
| `i18n.language`                    | `getLocale()`                                                                                     |
| `fallbackLng`                      | [The source locale, or `fallbacks`](authoring.md#locales-and-fallback)                            |
| Namespaces loaded on demand        | None needed: a page's bundle has the messages it imports                                          |

```sh
vp exec effect-l10n migrate --from i18next --context male --context female 'public/locales/{locale}/{namespace}.json'
```

The default namespace, `translation`, adds nothing to the IDs; any other goes in front, so `cart` in `checkout.json` is `m.checkout_cart`. i18next's language detector keeps the language under `i18nextLng`; set `cookie.name` and `localStorageKey` to that, as for Paraglide above.

## Check the result

Run `effect-l10n validate`, and [`status`](cli.md) for how complete each language is. Text that was missing before shows up as [`missing-translation`](authoring.md#missing-translations-fail-the-build) errors, which you can lower to warnings until it is written.

Then compare a few screens. Two things differ by design: a number in a plain placeholder is now written for the locale ("1,234"), and placeholders are wrapped in invisible characters that keep right-to-left names from reordering a sentence, which can matter to a test that compares text ([how to turn them off](web.md#calling-messages)).
