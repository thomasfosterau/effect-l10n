# The web target

> [!WARNING]
> Experimental: the emitted API and the options will change before 1.0.

`@thomasfosterau/effect-l10n-web` compiles a project to plain JavaScript for browsers, Node, Deno, Bun and edge runtimes: one ES module per message, typed by its `.d.ts`, over a small generated runtime that tracks the current locale. The output calls `Intl` directly and imports neither Effect nor a MessageFormat parser ([ADR 0003](adr/0003-effect-at-build-time-only.md), [ADR 0009](adr/0009-web-output.md)).

```ts
// effect-l10n.config.ts
import { defineConfig } from "@thomasfosterau/effect-l10n/Config";
import { web } from "@thomasfosterau/effect-l10n-web/WebTarget";

export default defineConfig({
  sourceLocale: "en",
  locales: ["en", "de", "ar"],
  catalogs: ["src/**/*.messages.ts"],
  targets: [web({ strategy: ["url", "cookie", "preferredLanguage", "baseLocale"] })],
});
```

[Config](config.md#the-web-target) lists the target's options.

## Output

The compiler writes it to `<outDir>/web/` (`generated/l10n/web/` by default):

| File                                     | Contents                                                                       |
| ---------------------------------------- | ------------------------------------------------------------------------------ |
| `messages/<id>.js`, `messages/<id>.d.ts` | One message, every locale inlined, exported under its identifier               |
| `messages/<locale>/<id>.js`              | With `layout: "split"`, one locale of a message, loaded by `loadLocale`        |
| `messages/<locale>/<id>.js`, `.d.ts`     | With `layout: "perLocale"`, one message that formats in that locale alone      |
| `messages/<locale>.js`, `.d.ts`          | With `layout: "perLocale"`, re-exports that locale's tree                      |
| `messages.js`, `messages.d.ts`           | Re-exports every message, for `import * as m from ".../messages.js"`           |
| `package.json`                           | Marks the output as ES modules with no side effects, for bundlers              |
| `runtime.js`, `runtime.d.ts`             | The locales, the current locale, the configured strategies and the URL helpers |
| `server.js`, `server.d.ts`               | SSR middleware on the standard `Request` and `Response`                        |
| `internal.js`, `internal.d.ts`           | The MessageFormat functions and the helpers the message modules call           |

With `output: "ts"`, the message modules and `messages.ts` are TypeScript instead, typed inline; the runtime stays `.js` with its `.d.ts`.

### Layouts

`layout` sets where a message's locales go:

- `inline` (the default): every locale in the message's module. Messages format as soon as they are imported, and an app ships every locale of the messages it uses. The output's `package.json` says `"sideEffects": false`, so a bundler puts each message in the chunks of the pages that import it, even through `messages.js`.
- `split`: each locale in a module of its own, `messages/<locale>/<id>.js`, which the message imports on demand. `runtime.js` then exports `loadLocale(locale)`, which loads the imported messages in that locale; formatting in a locale that isn't loaded yet throws. Importing a message registers its loader, so this layout isn't marked free of side effects.

A locale only costs bytes for the messages it changes. A message lists a locale only where its text differs from what the locale's fallback chain resolves to (`en-AU` → `en-001` → `en`, or the project's `fallbacks`), and `internal.js` holds each chain once, so an untranslated regional locale adds no key to any message. In `split`, such a locale has no modules of its own: `loadLocale("en-AU")` loads the module it falls back to, and locales with the same text share one module. Inherited text in the same language and script still formats numbers and dates in the requested locale, so `en-AU` inheriting `en-001` text dates as Australian. Text inherited from another language or script formats in that text's locale instead — plurals, numbers, dates and direction — so English text served in `fr` says “0 items”, and in `ar` it runs left to right. A translation identical to its source is its own locale's text, and formats there.

```ts
import { getLocale, loadLocale } from "./generated/l10n/web/runtime.js";

await loadLocale(getLocale()); // before the first render
await loadLocale("de"); // before setLocale("de", { reload: false }); the adapters do this
```

A lazily loaded chunk that imports more messages calls `loadLocale` again before it renders; locales already loaded resolve at once. On the server, the SSR middleware loads the request's locale before it runs `resolve`; code that calls `withLocale` awaits `loadLocale` itself.

- `perLocale`: the inline tree, plus a tree per locale for an app built once per locale, such as a static site or an edge function per locale. `messages/<locale>/<id>.js` exports the message as a plain function in that locale, its fallback chain already resolved, with no loader and no other locale's text; `messages/<locale>.js` re-exports them. The exports have the same names and `Message` types as the inline tree, so the app's code doesn't change: the build points its imports of `messages.js` and `messages/<id>.js` at one locale's tree. A per-locale message formats in its own locale whatever the runtime's current locale, and throws if called with another `locale` option, so serve each build only to its locale (with the `url` strategy's prefixes or domains, say).

Point the imports at a locale's tree in whichever way the app's tooling supports. A Vite alias, one build per locale:

```ts
// vite.config.ts, built with LOCALE=de vp build
import { defineConfig } from "vite-plus";

const locale = process.env.LOCALE ?? "en";

export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^(.*\/generated\/l10n\/web\/messages)(\/[^/]+)?\.js$/,
        replacement: `$1/${locale}$2.js`,
      },
    ],
  },
  build: { outDir: `dist/${locale}` },
});
```

Subpath imports in `package.json`, chosen by a condition (`resolve.conditions` in Vite, `--conditions=de` in Node):

```json
{
  "imports": {
    "#messages": {
      "types": "./generated/l10n/web/messages.d.ts",
      "de": "./generated/l10n/web/messages/de.js",
      "ar": "./generated/l10n/web/messages/ar.js",
      "default": "./generated/l10n/web/messages/en.js"
    }
  }
}
```

Or an import map in each locale's HTML, for an app served unbundled:

```html
<script type="importmap">
  { "imports": { "/l10n/messages.js": "/l10n/messages/de.js" } }
</script>
```

Without any of these the inline tree is imported, which is what a dev server wants.

Which layout ships less depends on how much text each locale adds; see [Benchmarks](#benchmarks).

A message's export name is its ID's segments in `camelCase`, joined by `_` (`checkout_totalPrice` for `checkout.totalPrice`), with `_` appended to a reserved word.

## Calling messages

```ts
import * as m from "./generated/l10n/web/messages.js";

m.greeting({ name: "Ana" }); // in the current locale
m.items({ count: 3 }, { locale: "de" });
```

Parameters are typed from the functions the source reads them through: `number` for `:number`, `:integer`, `:offset` and `:percent`; `Date | number | string` for `:date`, `:time` and `:datetime`; a number or `{ value, currency }` for `:currency`; `ReadonlyArray<string>` for `:l10n:list`; a primitive otherwise. A message's description and context become its JSDoc.

The second argument takes `locale` and `bidiIsolation`: `default` wraps placeholders in Unicode isolates, as the reference formatter does, and `none` doesn't. The target's `bidiIsolation` option sets what a call that doesn't pass one gets, `default` unless the config says `none`; an app whose locales all write left to right and whose parameters never hold right-to-left text can turn the isolates off there. Formatting follows the reference formatter exactly, fallbacks included (`{$name}` for a missing parameter); the tests compare the two over the MessageFormat 2 conformance suite and across plural-heavy locales.

Bundlers drop the messages an app doesn't import, and the functions no imported message calls: an app that imports one plain message ships about 1.1 kB gzipped. CI holds the budgets in `packages/web/src/Size.test.ts`.

### Rich text

`.parts()` returns the formatted parts instead of a string, markup included, so a framework can render it. The markup names are typed:

<!-- sample
import * as m from "./generated/l10n/web/messages.js";
import type { Part } from "./generated/l10n/web/runtime.js";
-->

```ts
const parts = m.checkout_total.parts({ amount: 12.5, when: new Date() });
// Array<Part<"b">>

const render = (parts: ReadonlyArray<Part<"b">>): DocumentFragment => {
  const root = document.createDocumentFragment();
  const stack: Array<Node> = [root];
  for (const part of parts) {
    const top = stack[stack.length - 1]!;
    if (part.type === "markup") {
      if (part.kind === "open") stack.push(top.appendChild(document.createElement("strong")));
      else if (part.kind === "close") stack.pop();
    } else if (part.type === "fallback")
      top.appendChild(document.createTextNode(`{${part.source}}`));
    else top.appendChild(document.createTextNode(part.value));
  }
  return root;
};
```

The bidi isolates are parts of their own (`bidiIsolation`), so rendering their `value` as text keeps the isolation; a renderer can use `<bdi>` instead.

## The current locale

The runtime resolves the locale through `strategy`, in order, and falls back to the base locale (the source locale). Only the configured strategies are emitted.

| Strategy            | Client                                      | Server (`extractLocaleFromRequest`) | `setLocale`                      |
| ------------------- | ------------------------------------------- | ----------------------------------- | -------------------------------- |
| `url`               | `location.href`, through the URL helpers    | the request URL                     | navigates to the localised URL   |
| `cookie`            | `document.cookie` (`cookie.name`)           | the `Cookie` header                 | writes the cookie                |
| `header`            | —                                           | `Accept-Language`, by `q`           | —                                |
| `preferredLanguage` | `navigator.languages`                       | —                                   | —                                |
| `localStorage`      | `localStorage` (`localStorageKey`)          | —                                   | writes it                        |
| `globalVariable`    | a variable in the runtime                   | —                                   | sets it                          |
| `baseLocale`        | the base locale                             | the base locale                     | —                                |
| `custom-<name>`     | `defineCustomClientStrategy(name, handler)` | `defineCustomServerStrategy`        | the client handler's `setLocale` |

The default is `["cookie", "globalVariable", "preferredLanguage", "baseLocale"]`. Requested tags such as `de-AT` from `Accept-Language` or `navigator.languages` are matched by RFC 4647 lookup along CLDR parents (`negotiate`): `en-NZ` falls back to the project's `en-001` before `en`, and `es-MX` to `es-419` before `es`; a cookie, `localStorage` or custom value must name a project locale exactly.

The client resolves the locale once and keeps it, so formatting a message doesn't read the cookie or `navigator.languages` again. It reads the strategies again after `setLocale`, `overwriteGetLocale` or `defineCustomClientStrategy`, and, with `url`, whenever `location.href` changes, so `history.pushState` and the back button carry the URL's locale. A change the runtime can't see, such as a cookie set by a response, another tab writing `localStorage` or a custom strategy's own state, needs `invalidateLocale()`. On the server, `getLocale()` reads the request's locale through the middleware and caches nothing.

`runtime.js` exports:

- `locales`, `baseLocale`, `strategy`, `isLocale(value)` and `negotiate(requested)`.
- `getLocale()`, `invalidateLocale()`, and `setLocale(locale, { reload })`, which writes every strategy that keeps a locale and reloads the page unless `reload` is `false` (with `url`, it navigates instead).
- `onLocaleChange(listener)`, which returns a function that removes the listener.
- `overwriteGetLocale(fn)` and `overwriteSetLocale(fn)`, for a framework that keeps the locale in its own state. Each returns a function that puts back what it replaced.
- `extractLocaleFromRequest(request)`.
- `localeName(locale, { in })`, a locale's name for a language switcher from `Intl.DisplayNames`: in the current locale by default, so `localeName("en-AU")` is "English (Australia)", or in `in`, so `localeName("de", { in: "de" })` is "Deutsch". A tag it can't name comes back as it is. An app that doesn't import it ships none of it.
- `localeDirection(locale?)`, a locale's text direction for `dir`: `"rtl"` for the right-to-left locales of the project, `"ltr"` for the rest, the current locale's by default. An app that doesn't import it ships none of it.
- With `layout: "split"`, `loadLocale(locale)`.

## The time zone

A `:date`, `:time` or `:datetime` placeholder with a `timeZone` option uses that zone. Any other uses the first of these there is:

1. The zone set for the request or the page.
2. The config's [`timeZone`](authoring.md#the-time-zone).
3. The host's zone: the server's on the server, the reader's in a browser. The two can render different text for the same instant, so a server-rendered app should set one of the others.

`runtime.js` exports:

- `getTimeZone()`, the zone in use, or `undefined` for the host's, and `defaultTimeZone`, the config's.
- `setTimeZone(zone)`, for the page. `undefined`, or a zone `Intl` doesn't know, goes back to the default. It doesn't render anything again, so set it before the first render.
- `overwriteGetTimeZone(fn)`, for a framework that keeps the zone in its own state. `fn` returns a zone that `Intl` knows, or `undefined` for the page's or the default.
- `knownTimeZone(value)`, a zone as `Intl` names it, or `undefined` if it doesn't know it.

On the server, pass the request's zone to the [middleware](#server-side-rendering). To show each reader their own time, keep their zone in a cookie, render with it, and give the page the zone it was rendered in:

<!-- sample
import { setTimeZone } from "./generated/l10n/web/runtime.js";
import { middleware } from "./generated/l10n/web/server.js";

declare const request: Request;
declare const timeZoneCookie: (request: Request) => string | undefined;
declare const render: (options: {
  locale: string;
  dir: string;
  timeZone: string | undefined;
}) => Response;
-->

```ts
// The server. `timeZoneCookie` reads the cookie; a zone Intl doesn't know is ignored.
middleware(request, ({ locale, dir, timeZone }) => render({ locale, dir, timeZone }), {
  timeZone: (request) => timeZoneCookie(request),
});

// The page, before it hydrates: the zone the server used, which it wrote in the HTML.
setTimeZone(document.documentElement.dataset.timeZone);

// And for the next request, the reader's own.
document.cookie = `time-zone=${Intl.DateTimeFormat().resolvedOptions().timeZone}; path=/`;
```

## URLs

With the `url` strategy, `url` sets how a URL carries the locale:

- `mode: "prefix"` (the default): a path prefix, `/de/about`. The base locale has none unless `prefixBaseLocale` is `true`.
- `mode: "domain"`: a host per locale, from `domains` (`{ en: "example.com", de: "example.de" }`).
- `pathnames`: localised paths by canonical path, `{ "/about": { de: "/ueber-uns" } }`, in `prefix` and `domain` mode.
- `mode: "pattern"`: routes from `patterns`, each a canonical [`URLPattern`](https://developer.mozilla.org/docs/Web/API/URLPattern) pathname and its pathname in each locale. The groups carry over, so `/blog/:slug` ↔ `/de/artikel/:slug`:

  <!-- sample
  import { web } from "@thomasfosterau/effect-l10n-web/WebTarget";
  -->

  ```ts
  web({
    strategy: ["url", "cookie", "baseLocale"],
    url: {
      mode: "pattern",
      patterns: [
        { pattern: "/blog/:slug", localized: { de: "/de/artikel/:slug", en: "/blog/:slug" } },
        { pattern: "/:path(.*)?", localized: { de: "/de/:path(.*)?", en: "/:path(.*)?" } },
      ],
    },
  });
  ```

  A URL's locale is the first localised pathname it matches, route by route and within a route in the order written, so list a catch-all such as `/:path(.*)?` last. A locale a route doesn't list keeps the canonical pathname, and a URL no route matches stays as it is. Named groups, regexp groups, wildcards and `{...}?` blocks carry over; the host, search and hash are kept. The runtime needs the `URLPattern` global (Node 24 and current browsers), or a polyfill.

The runtime then exports `localizeUrl(url, { locale })` and `deLocalizeUrl(url)`, which return `URL`s; `localizeHref(href, { locale })` and `deLocalizeHref(href)`, which keep a relative href relative while it stays on the same origin; `extractLocaleFromUrl(url)`; and `alternates(url)`, every locale's URL and `x-default`, for `<link rel="alternate" hreflang>`.

## Custom functions

The web target implements the default functions, drafts included, and `:l10n:list` and `:l10n:relativeTime` ([Authoring](authoring.md#messages)); `internal.js` exports each as its own binding, so an app ships only the functions its messages call. For a project's own function, give its JavaScript in `functions`, by MessageFormat name: the source of a definition object, which `internal.js` embeds beside the defaults, so it can't import or close over anything. One named after a default function replaces it.

<!-- sample
import { web } from "@thomasfosterau/effect-l10n-web/WebTarget";
-->

```ts
web({
  functions: {
    "x:gender": `{
      operand: (v) => {
        if (v === "masculine" || v === "feminine" || v === "neuter") return v;
        throw new TypeError("not a gender");
      },
      resolve: ({ operand }) => ({
        type: "x:gender",
        value: operand,
        format: () => ({ type: "string", value: operand }),
        select: (keys) => keys.filter((key) => key === operand),
      }),
    }`,
  },
});
```

A definition mirrors `MessageFunction.make`, which the reference formatter runs:

- `operand(value)`: decodes the operand's value (`undefined` with no operand); throwing rejects it, and the expression falls back. It defaults to the value as it is.
- `options`: a decoder per option name; one that throws leaves its option out and lists it in `rejected`.
- `literal`: options only a literal may set; `inherit`: options read from the operand's resolved options, every option by default.
- `resolve({ locale, dir, timeZone, operand, options, rejected, argument })`: the resolved value, or `undefined` (or a throw) to fall back. `timeZone` is what `getTimeZone()` returns. `argument` is the operand's resolved `{ type, value, options }`, if it has one.

The resolved value has a `type`, the `value` a later function reads, the `options` it passes on, a `dir` (`auto` by default), `format()`, which returns `{ type, value, parts? }`, and `select(keys)`, which returns the matching keys, best first. Without `format` a placeholder falls back, and without `select` a `.match` takes `*`; either throwing does the same. A parameter read through a custom function is typed `unknown`. The type that `format()` returns is the `type` of the part `.parts()` gives, and `Part` lists the types it can have: `string`, `number`, `datetime`, `l10n:list`, `l10n:relativeTime` and the name of each function in `functions`. So return the function's own name or one of the others.

Without an implementation, formatting with a function the target doesn't know is an `unsupported-feature` error, and selecting on one falls back to `*`, as the reference formatter does for an unknown function.

## Server-side rendering

`server.js` exports `middleware(request, resolve, { redirect, timeZone })`, on the standard `Request` and `Response`, so it fits any server that has them (Node frameworks, Deno, Bun, workers). It resolves the request's locale with `extractLocaleFromRequest` and runs `resolve({ request, locale, dir, timeZone })` with that locale current: `getLocale()` and every message read it, isolated from concurrent requests, and `dir` is the locale's text direction for `<html dir>`. With the `url` strategy, a `GET` whose URL isn't in that locale is redirected (`307`) to the URL that is, unless `redirect` is `false`. `timeZone` is the request's [time zone](#the-time-zone), or a function of the request that returns it, and is isolated in the same way. `withLocale(locale, f)` and `withTimeZone(zone, f)` do the same for code outside a request.

`server.js` imports only `runtime.js`, so it loads on any runtime. It keeps the current locale and time zone across `await` with the first of these it finds:

- `AsyncContext.Variable`, from the TC39 [`AsyncContext`](https://github.com/tc39/proposal-async-context) proposal, where the runtime ships it.
- A global `AsyncLocalStorage`, as Cloudflare Workers expose with `nodejs_als` or `nodejs_compat`.
- `AsyncLocalStorage` through `process.getBuiltinModule("node:async_hooks")`: Node 20.16 and 22.3 or later, Deno and Bun.

With none of these, the locale is current only for synchronous code: `withLocale` with a synchronous `f` works as before, but after the first `await` in `resolve`, `getLocale()` gives the base locale. There, pass the `locale` that `resolve` receives to each message (`hello({ name }, { locale })`).

`examples/ssr` is a complete server.

## Benchmarks

`packages/web/bench` builds one app five ways and measures it: effect-l10n in each layout, [Paraglide JS](https://inlang.com/m/gerre34r/library-inlang-paraglideJs) 3.2 with its default message modules, and [formatjs](https://formatjs.github.io) (`@formatjs/intl` 6.2) set up as its docs recommend, with messages precompiled to ASTs, a JSON catalog per locale loaded on demand and the parser aliased away. Run it with `vp test bench --run --reporter=verbose` in `packages/web`, after `vp exec playwright install chromium` (or with `CHROMIUM_PATH` naming a Chromium).

The app imports twenty messages (five each of a greeting with a parameter, a plural, a date and a currency amount) and formats them in `de`, which isn't the base locale. Each locale's text is drawn from a vocabulary of its own, so locales compress against each other no better than real translations do: `short` text is three words a message, like interface labels, and `long` is sixty, like paragraphs of copy. Every library formats the same strings, bidi isolates aside, and the benchmark checks that it does.

### What a visitor downloads

The gzipped size of every chunk a visitor in one locale loads, bundled and minified by Vite+ (Rolldown). Inline and per-locale effect-l10n and Paraglide JS load one chunk, formatjs two (the app and the locale's catalog), and the split layout 22 (the app, and each message's module in the locale). The per-locale app imports `messages/de.js`, as an alias would resolve it.

| Text  | Locales | effect-l10n inline | effect-l10n split | effect-l10n per-locale | Paraglide JS | formatjs |
| ----- | ------: | -----------------: | ----------------: | ---------------------: | -----------: | -------: |
| short |       2 |             5.1 kB |            9.6 kB |                 4.7 kB |       2.7 kB |   7.4 kB |
| short |      10 |             7.5 kB |           11.2 kB |                 4.8 kB |       5.1 kB |   7.6 kB |
| short |      40 |            15.7 kB |           18.0 kB |                 4.8 kB |      13.3 kB |   8.0 kB |
| long  |       2 |            10.3 kB |           13.1 kB |                 7.4 kB |       7.9 kB |  10.0 kB |
| long  |      10 |            33.2 kB |           14.8 kB |                 7.4 kB |      30.5 kB |  10.1 kB |
| long  |      40 |           118.6 kB |           21.6 kB |                 7.5 kB |     117.7 kB |  10.6 kB |

Inline effect-l10n and Paraglide JS both inline every locale and grow at the same rate; effect-l10n's fixed cost is about 2.5 kB more, for its MessageFormat 2 fallbacks, `.parts()`, bidi isolation and the string path that keeps formatting fast. The split layout pays twice for each message: a loader per locale, whose hashed chunk name barely compresses, stays in the entry, and each locale's module is a request of its own. That loses to inlining whenever a locale adds little text, and wins by a widening margin once it adds a lot. formatjs ships one locale's whole catalog, which a bundler can't tree-shake, over a runtime of about 7 kB, so it stays flat. The per-locale layout stays flat too, and smallest from ten locales up: it ships only the messages the app imports, in one locale, with no locale map or loader.

### Format throughput

Formatting all twenty messages once, in iterations a second (higher is faster). The number of locales made no measurable difference, so these are from the 10-locale app. In Node 24, with the locale in a global variable:

| effect-l10n inline | effect-l10n split | effect-l10n per-locale | Paraglide JS | formatjs |
| -----------------: | ----------------: | ---------------------: | -----------: | -------: |
|             21,700 |            20,400 |                 20,700 |        1,900 |   11,100 |

In headless Chromium 158, the median of five one-second rounds, with the locale in a global variable and with each library's default strategies (which read the cookie first). The runtime resolves the locale once, so its default strategies cost nothing per message; before it cached the locale, effect-l10n ran at about 5,100 with them:

| Strategies      | effect-l10n inline | effect-l10n split | effect-l10n per-locale | Paraglide JS | formatjs |
| --------------- | -----------------: | ----------------: | ---------------------: | -----------: | -------: |
| global variable |             34,200 |            26,000 |                 38,800 |        2,300 |   12,100 |
| default         |             30,200 |            21,300 |                 32,300 |        2,100 |   10,500 |

Chromium's numbers vary by up to about 30% from run to run; formatjs has no strategies, so its rows differ only by noise.

Every layout runs the same code once a locale is loaded, and the per-locale layout skips looking the locale up on each call. Paraglide JS spends most of its time in the dates: without a `timeZone` option it builds a new `Intl.DateTimeFormat` for every call, where the others cache one per locale and options.

Calling a message for its string doesn't build its `.parts()`. Every pattern compiles to a string concatenation, and a parameter read with no function formats in place, with no value built for it; `.parts()` runs the same concatenation and splits it where each placeholder's parts go. A function call whose options are all literals is decoded once, when its module loads, and keeps its `Intl` formatters for each locale, so the hot path does no cache lookups; and an integer's exact-match key comes from `String` rather than `BigInt`. Per call, in Node 24, on the golden output in `de` with the locale passed:

| Message                                 |   Before |    After |
| --------------------------------------- | -------: | -------: |
| `greeting` (`Hallo, {$name}!`)          |   422 ns |    80 ns |
| `items` (`:integer` plural, `other`)    | 4,340 ns | 1,000 ns |
| `checkout.total` (`:currency`, `:date`) | 9,350 ns | 3,700 ns |

Before the string path, the same app formatted about 12,000 times a second in Node 24, and about 20,000 in Chromium with the locale in a global variable.

### The default

`inline` stays the default: most apps have a handful of locales and interface-sized text, where it ships the least, and it needs no loading step. Choose `perLocale` when the app can be built once per locale (a static site, or an edge function per locale prefix or domain): it ships the least of the three layouts at every locale count. Choose `split` when one build serves every locale and each locale adds a lot of text to the messages an app uses: from about ten locales with paragraph-length copy, or forty with short labels where the margin is small either way. [ADR 0011](adr/0011-web-split-layout.md) and [ADR 0014](adr/0014-web-per-locale-layout.md) record the decisions.

## Framework adapters

Svelte has an adapter over the runtime, with SvelteKit wiring: see [the framework adapters](adapters.md). The pieces any adapter builds on (the runtime's types, a reactive locale store and the rich-text tree) are in the core library's `@thomasfosterau/effect-l10n/adapter`.
