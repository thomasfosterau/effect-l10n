# Authoring

How a project's source messages, catalogs, config and translations fit together. [Config](config.md) lists every config key, and the API reference is in each module's doc comments.

## Messages

`Message.make(source, options)` declares a source-locale message in MessageFormat 2. Without `params`, the parameter types are inferred from the pattern; with `params`, each schema's type must fit what the pattern reads the parameter as. The options also carry translator notes: `description`, `context`, `maxLength`, `screenshots`, `doNotTranslate` and `tags`. Making a message parses nothing; the project loader parses and validates every message.

Besides MessageFormat 2's default functions, messages can call two over `Intl` formatters, in the `l10n:` namespace (the spec reserves `u:` for its own):

- `{$names :l10n:list}` formats an array of strings as "Ana, Ben and Cy" (`Intl.ListFormat`). Options: `type` (`conjunction`, `disjunction` or `unit`) and `style` (`long`, `short` or `narrow`). An item that runs the other way from the locale, such as a Latin name in Arabic, goes in a bidi isolate of its own, so that the list keeps the locale's order; formatting with `bidiIsolation: "none"` leaves it out.
- `{$days :l10n:relativeTime unit=day}` formats a number of units from now as "in 3 days" or "3 days ago" (`Intl.RelativeTimeFormat`). `unit` is required (`year`, `quarter`, `month`, `week`, `day`, `hour`, `minute` or `second`); `numeric=auto` allows "tomorrow", and `style` is as for lists.

Neither selects. A parameter read through `:l10n:list` is typed `ReadonlyArray<string>`, and one read through `:l10n:relativeTime` a number.

## Building messages with `Mf`

`Mf` writes the same MF2 with typed values instead of a string. Parameters are values, patterns are tagged templates, and selection can sit anywhere in a pattern:

```ts
import * as Message from "@thomasfosterau/effect-l10n/Message";
import * as Mf from "@thomasfosterau/effect-l10n/Mf";
import * as Schema from "effect/Schema";

const name = Mf.param("name");
const count = Mf.integer("count");
const tone = Mf.param("tone", Schema.Literals(["formal", "casual"]));
const price = Mf.currency("amount", { currency: "EUR" });

export const greeting =
  Mf.message`${Mf.select(tone, { formal: "Dear", other: "Hi" })} ${name}`.pipe(
    Message.annotate({ description: "Shown on the dashboard header", maxLength: 40 }),
  );

export const basket = Mf.message`${name} has ${Mf.plural(count, {
  0: "no items",
  one: "one item",
  other: Mf.t`${count} items`,
})} totalling ${price}.`;
```

- `Mf.param(name)` is a bare placeholder (`{$name}`); a schema narrows its type. `Mf.string`, `Mf.number`, `Mf.integer`, `Mf.percent`, `Mf.currency`, `Mf.unit`, `Mf.offset`, `Mf.date`, `Mf.time`, `Mf.datetime`, `Mf.list` and `Mf.relativeTime` call the built-in functions with typed options, and `Mf.call(fn)` wraps any other `MessageFunction`. Pass a variable instead of a name to format it another way, or as an option's value to read it there.
- `` Mf.t`…` `` is a fragment, `Mf.concat(...parts)` joins parts built in code, and `Mf.markup(name, children, options)` and `Mf.standalone(name, options)` write markup.
- `Mf.plural` (CLDR categories or exact numbers), `Mf.ordinal` and `Mf.select` (string keys, checked against a literal schema) require `other` — except `Mf.select`, which can leave `other` out when every key of the variable's literal schema has a case; the last case given is then the catch-all. Wherever they appear, the builder declares each selected variable with `.input` and writes one `.match` with a variant per combination of keys, so several selectors multiply variants. Selecting on one variable two ways throws `ConflictingSelector`.
- `` Mf.message`…` `` and `Mf.toMessage(fragment)` give a `Message` typed by every part's parameters; `Message.annotate` adds notes to any message. `Mf.toSource(fragment)` gives the MF2 text. Typed translations take fragments too (see [In TypeScript](#in-typescript)).

## Catalogs and message IDs

A catalog is a module whose exports are messages. Exported plain objects are namespaces, and `Catalog.make({ ... })` types one. A `default` export that is an object is read as the module's root. A message's ID is its export path (`checkout.total`), unless it sets `id`. All catalog files matched by the config's `catalogs` globs share one namespace, so the same ID in two files is a `duplicate-message-id` error.

An ID is dot-separated identifiers, each matching `[A-Za-z][A-Za-z0-9_]*`. Targets mangle it the same way every time:

| Platform | Rule                                                                        | `checkout.totalPrice`  |
| -------- | --------------------------------------------------------------------------- | ---------------------- |
| Android  | each segment in `snake_case`, joined by `_`                                 | `checkout_total_price` |
| Swift    | namespaces in `PascalCase` as nested enums, the last segment in `camelCase` | `Checkout.totalPrice`  |
| Kotlin   | each segment in `camelCase`, as nested namespaces                           | `checkout.totalPrice`  |
| Web      | each segment in `camelCase`, joined by `_`                                  | `checkout_totalPrice`  |

Two IDs that mangle to the same identifier, such as `fooBar` and `foo_bar`, are a `message-id-collision` error.

## Locales and fallback

Locales are canonical BCP 47 tags. A locale without a translation falls back along its chain: the config's `fallbacks` entry for it, otherwise its parent and the parent's chain when it is a regional variant, otherwise its CLDR parents (`de-CH` → `de`, `en-AU` → `en-001`, `es-MX` → `es-419` → `es`); then the source locale.

### Regional variants

A regional variant holds only the messages that differ from its parent. Text several variants share goes in a layer: a locale with translations that isn't served itself.

<!-- sample
import { defineConfig } from "@thomasfosterau/effect-l10n/Config";
-->

```ts
export default defineConfig({
  sourceLocale: "en",
  locales: ["en", "en-AU", "en-GB", "en-US"],
  layers: ["en-001"],
  variants: { "en-AU": "en-001", "en-GB": "en-001", "en-US": "en" },
  catalogs: ["src/**/*.messages.ts"],
});
```

Here `translations/en-001.json` holds `colour` once for Australia and Britain, `en-AU.json` holds only what is Australian, and `en-US.json` may be empty. Variants and layers are partial: what their chain gives isn't a `missing-translation`, and no target emits a layer. A variant's override is made from the text its chain would otherwise give, so when that text changes, the override is a `stale-translation`. See [ADR 0015](adr/0015-regional-variants.md).

### Pseudo-locales

A pseudo-locale is the source text made strange, to show untranslated strings, cramped layouts and left-to-right assumptions before any translation exists. `pseudoLocales` generates them, and every target serves them like any other locale:

<!-- sample
import { defineConfig } from "@thomasfosterau/effect-l10n/Config";
-->

```ts
export default defineConfig({
  sourceLocale: "en",
  locales: ["en", "de"],
  // Only when asked, so a release build never ships them.
  pseudoLocales: process.env["L10N_PSEUDO"] ? ["en-XA", "ar-XB"] : [],
  catalogs: ["src/**/*.messages.ts"],
});
```

- `en-XA` accents each letter, makes English about 30% longer and puts each message in brackets: `Hello, {$name}!` becomes `[Ĥééļļöö, {$name}!]`. Text without accents wasn't extracted, and a missing bracket means the text was cut off.
- `ar-XB` reads right to left, with each word reversed.

Only literal text changes: variables, functions, markup and selectors stay as they are. `doNotTranslate` messages keep the source text. The generated translations aren't validated or drafted, so a longer text raises no `too-long`. Neither tag may also be in `locales` or `layers`. Keep them out of a release, where a visitor who asks for Arabic would get `ar-XB` if the app has no Arabic. See [ADR 0019](adr/0019-pseudo-locales.md).

### The time zone

A date or time placeholder formats in the zone its `timeZone` option names, and otherwise in the host's. `timeZone` in the config sets the zone for those without the option, so that a server and a browser render the same text:

<!-- sample
import { defineConfig } from "@thomasfosterau/effect-l10n/Config";
import { rest } from "./rest";
-->

```ts
export default defineConfig({
  // ...
  timeZone: "Australia/Melbourne",
});
```

It is an IANA zone name. An app can set another zone at run time, such as each reader's own: see [the web target](web.md#the-time-zone), [the Apple target](apple.md#the-time-zone) and [the Android target](android.md#the-time-zone). A date/time literal without an offset (`2026-01-02T15:04:06`) is a time on that zone's clock. `timeZone=input` ignores the setting: it shows a value in the zone the value was written in. See [ADR 0020](adr/0020-time-zone.md).

## Translations

Translations live in `translations.dir`: JSON files, which suit tools and translators, and TypeScript modules the type checker checks against the catalog. JSON files are always loaded. TypeScript modules are opt-in because loading one executes it: set `translations.modules` to `true` to enable them. Both formats can be used, even for one locale. While modules are disabled, each `.ts` file is skipped with a `typescript-translations-disabled` warning; declaration files are ignored.

### In TypeScript

Opt in explicitly in `effect-l10n.config.ts` (or pass `--translation-modules` to `effect-l10n init`):

<!-- sample
import { defineConfig } from "@thomasfosterau/effect-l10n/Config";
import { rest } from "./rest";
-->

```ts
export default defineConfig({
  // ...
  translations: { format: "json", dir: "translations", modules: true },
});
```

`Translation.make(catalog, locale, messages)` takes one translation for every message of `catalog` that isn't `doNotTranslate`, keyed by message ID. A missing message, a key the catalog doesn't have, a translation that reads a variable its source doesn't, and a locale that isn't shaped like a language tag (`de_CH`) are type errors:

```ts
// translations/de.ts
import * as Translation from "@thomasfosterau/effect-l10n/Translation";
import * as catalog from "../src/app.messages";

export default Translation.make(catalog, "de", {
  greeting: "Hallo, {$name}!",
  "checkout.total": "Summe: {$amount :currency currency=EUR}",
});
```

A translation can also be built with `Mf`: a fragment, or a function that receives the source's parameters as variables, which formats them its own way if it likes. Either is held to the source's variables like a string:

<!-- sample
import * as Mf from "@thomasfosterau/effect-l10n/Mf";
import * as Translation from "@thomasfosterau/effect-l10n/Translation";
import * as catalog from "./src/app.messages";
-->

```ts
export default Translation.make(catalog, "de", {
  greeting: ({ name }) => Mf.t`Hallo, ${name}!`,
  "checkout.total": ({ amount }) => Mf.t`Summe: ${Mf.currency(amount, { currency: "EUR" })}`,
});
```

`catalog` is a catalog module's namespace or a `Catalog.make` tree. IDs follow the catalog's (`checkout.total`, or a message's own `id`). With several catalog files, pass their union (`{ ...app, ...checkout }`) or write one `make` per file. For a regional variant or a layer, which hold only what differs, `Translation.partial` takes the same arguments with every message optional. The loader reads every export of a `.ts` module in `translations.dir` that `make` or `partial` returned, and counts each translation as `final`.

### In JSON

Other translations are JSON files, one per locale:

```json
{
  "$schema": "../node_modules/@thomasfosterau/effect-l10n/schema/translations.json",
  "locale": "de",
  "messages": {
    "greeting": "Hallo, {$name}!",
    "checkout.total": {
      "source": "Summe: {$amount :currency currency=EUR}",
      "state": "reviewed",
      "sourceHash": "1:c41b7f0e96d2a853",
      "contextHash": "1:cbf29ce484222325"
    }
  }
}
```

`$schema` is optional. It names the package's JSON Schema for these files, by its path from this one, so that an editor completes and checks them; `init` writes it, and the commands that write translations keep it.

`sourceHash` is the hash of the text the translation was made from: the source message, or for a regional variant or layer the text its chain would otherwise give. It is of the parsed message, so changing only how a message is written, such as its spacing or quoting, leaves its translations current. `contextHash` is the hash of the message's `context`, so that a change to it marks the translation stale too, and the finding says which changed. Without a hash, that part counts as current; `effect-l10n sync` records the ones that are missing. `Translation.hashSource` and `Translation.hashContext` make them; [ADR 0021](adr/0021-source-hashes.md) specifies the format, and how hashes from 0.2.0 and earlier are read.

Each translation is checked against its source message: `unknown-variable` and `selector-mismatch` are errors; `missing-variable`, `missing-plural-category` (for the target locale's CLDR categories), `stale-translation` and `extra-translation` are warnings. A file for a locale the config doesn't list in `locales` or `layers` is an `unknown-locale` error, and a second translation of a message in one locale is a `duplicate-translation` warning that names the file used instead.

### Requiring review

By default a draft ships as soon as it is written. To hold it back until a person has checked it, set `requiresReview: true` on a message whose wording matters, such as legal or safety text, or in the config for every message:

<!-- sample
import * as Message from "@thomasfosterau/effect-l10n/Message";
-->

```ts
export const terms = Message.make("By continuing you accept…", { requiresReview: true });
```

Each translation of such a message that nobody has vouched for is then an `unreviewed-translation` error: one whose state is `new` or `stale`, or that has no recorded state, as a bare string does. `translated`, `reviewed` and `final` pass, so a translator's tool can mark its own work `translated`. A message's `requiresReview: false` exempts it from the config's requirement.

`effect-l10n review` records a review ([the CLI](cli.md)). It sets the state to `reviewed`, updates both hashes, and for a machine draft says in `origin.review` who and when. If the source changes after that, the translation is `stale-translation` but still counts as reviewed; raise that finding to `error` to stop it shipping. See [ADR 0023](adr/0023-required-review.md).

### Missing translations fail the build

A served locale that isn't partial must translate every message: `missing-translation` is an error, so `compile` and `validate` exit with 1 until every message has a translation somewhere along the locale's chain, the source excepted. A regional variant or layer never misses one. To ship while translations are under way, lower the finding in the config:

<!-- sample
import { defineConfig } from "@thomasfosterau/effect-l10n/Config";
import { rest } from "./rest";
-->

```ts
export default defineConfig({
  // ...
  severities: { "missing-translation": "warning" },
});
```

`severities` changes any finding's severity, or turns it `off`. Its keys are the codes in [diagnostics](diagnostics.md), and an unknown code, such as a typo, is a type error and a `ConfigError`. See [ADR 0017](adr/0017-strict-translations.md).

### Unused messages

List the app's own code in `usedIn`, as globs relative to the config, and `validate` reports a message that nothing in it uses as an `unused-message` warning:

<!-- sample
import { defineConfig } from "@thomasfosterau/effect-l10n/Config";
import { rest } from "./rest";
-->

```ts
export default defineConfig({
  // ...
  usedIn: ["src/**/*.{ts,svelte}", "../ios/Sources/**/*.swift"],
});
```

A message is used when the code names it as one of the config's targets does: `basket_items` for the web, `Basket.items` or the key `"basket.items"` for Apple, `Basket.items` or `R.plurals.basket_items` for Android. This is a search of the text, not of the program:

- A name in a comment, or one that means something else, also counts, so a short ID such as `title` is seldom reported.
- A name built at run time, such as ``m[`status_${state}`]``, or a Swift enum behind a `typealias`, isn't seen. Its messages are reported though they are used; naming them in a comment there is enough to stop that.

The catalogs, the output directory, `node_modules` and `.d.ts` files are never searched, whatever the globs match. `validate --target` doesn't look, because the other targets' code may use the message, and neither does a project with a target that has no `accessors` ([building a target](targets.md#the-target)). See [ADR 0025](adr/0025-unused-messages.md).

## Machine translation

A config's `translator` drafts translations with a model. It is a `Translator` service: one function from a request to the drafted text and the `agent` (`provider` and `model`) that wrote it. Wrap any model client in one:

<!-- sample
import { rest } from "./rest";
-->

```ts
import { defineConfig } from "@thomasfosterau/effect-l10n/Config";
import * as Effect from "effect/Effect";

export default defineConfig({
  // ...
  translator: {
    translate: (request) =>
      Effect.succeed({ text: request.text, agent: { provider: "echo", model: "identity" } }),
  },
});
```

A request has the source and target locale and the text, and, where the project has them:

- the message's `description`, `context`, `maxLength`, `screenshots` and `tags`;
- `plurals`: each variable the message selects a plural by, with the categories the target language needs a variant for;
- `previous`: the stale translation being replaced;
- `instructions`: the config's own guidance, such as a glossary, tone or form of address.

`instructions` in the config is one text for every locale, or `all` for every locale with `locales` for some, which follows it:

<!-- sample
import { defineConfig } from "@thomasfosterau/effect-l10n/Config";
import { rest } from "./rest";
export default defineConfig({
  ...rest,
// sample
});
-->

```ts
instructions: { all: "Keep product names in English.", locales: { de: "Address the reader as Sie." } },
```

`effect-l10n translate` (or `Translator.fill`) drafts every missing translation, and every stale one that is still `new`, for the served locales; it leaves `translated`, `reviewed` and `final` translations, any in a TypeScript module, and `doNotTranslate` messages alone. A regional variant's draft starts from its parent's text. Each draft is checked against its source like any translation, and one with an error is reported, not written. A draft replaces a stale translation in the JSON file it is in, and otherwise goes to `<dir>/<locale>.json`. The command saves each draft as it arrives, so one stopped part-way keeps what it has and the next run continues from there; `Translator.fillStream` does the same from code. A draft is written with state `new`, the `sourceHash` of the text it was made from, the message's `contextHash`, and an `origin`:

```json
"checkout.total": {
  "source": "Summe: {$amount :currency currency=EUR}",
  "state": "new",
  "sourceHash": "1:c41b7f0e96d2a853",
  "contextHash": "1:cbf29ce484222325",
  "origin": { "agent": { "provider": "example", "model": "example-model" }, "at": "2026-12-17T00:00:00.000Z" }
}
```

`origin` stays with the translation, so a disclosure can say which model drafted it. `Translation.review` records a person's review: the state becomes `reviewed`, and `origin.review` says who and when, with outcome `revised` when they changed the text. `Translator.translateText` translates plain text, such as content, with the same service. See [ADR 0018](adr/0018-machine-translation.md).
