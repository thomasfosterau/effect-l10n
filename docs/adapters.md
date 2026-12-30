# Framework adapters

An adapter sits over the [web target](web.md)'s generated runtime and gives a framework the current locale as reactive state, a `<Message>` that renders `.parts()` with typed markup, router integration for the `url` strategy, and SSR wiring for its meta-framework over the generated `server.js`. None imports `effect` at runtime; [ADR 0012](adr/0012-framework-adapters.md) records the shape.

| Package                                                    | Framework | Meta-framework           | Example                                       |
| ---------------------------------------------------------- | --------- | ------------------------ | --------------------------------------------- |
| [`@thomasfosterau/effect-l10n-svelte`](../packages/svelte) | Svelte 5  | SvelteKit (`/SvelteKit`) | [`examples/sveltekit`](../examples/sveltekit) |

## The core: `@thomasfosterau/effect-l10n/adapter`

What any adapter builds on is in the core library, with no imports, so it runs in the browser:

- `Runtime`: the generated runtime's and `server.js`'s types, as far as an adapter calls them.
- `LocaleStore.make(runtime, { initial, navigate, href })`: the locale, following the Svelte store contract (`get`, `subscribe`, `set`). `set(l)` navigates to the current page's URL in `l` when the runtime has the `url` strategy and the store has `navigate`, and otherwise calls the runtime's `setLocale` without a reload; `syncUrl(href)` takes the locale from a URL the router reached; `install(getLocale?)` makes the runtime's `getLocale` read the store in a browser, so a message called anywhere renders in the locale on screen. An adapter passes a `getLocale` whose reads its framework tracks, so that such a call also updates when the locale changes.
- `Rich.tree(parts)`: a message's flat parts nested into text and markup elements, which a framework renders as its own nodes; `Rich.render(nodes, { text, markup })` folds that tree.

With `layout: "split"` the runtime has a `loadLocale`, and the store waits for it: `set(l)`, `syncUrl(href)` and the runtime's own `setLocale` keep the current locale until `l` has loaded, and the last change asked for wins. `loading` is a second store, of the locale being loaded or `undefined`, for a progress indicator. A failed load keeps the current locale and goes to the `onLoadError({ locale, cause })` option, or is an unhandled rejection without it. The first render has nothing to wait in, so load its locale before mounting or hydrating, and call `loadLocale` again for a lazily loaded page that brings more messages.

## Svelte and SvelteKit

Bind the adapter to your project's generated runtime once; what it returns is typed by your locales:

```ts
// src/l10n.ts
import { SvelteL10n } from "@thomasfosterau/effect-l10n-svelte";
import * as runtime from "../generated/l10n/web/runtime.js";

export const { provide, useLocale } = SvelteL10n.make(runtime);
```

`provide(options)`, called in a root component, puts the locale store in context, starting from the locale the server rendered so hydration matches; `useLocale()` reads it. Read it as `$locale` and change it with `locale.set(l)`. A message or URL helper called in a template follows the locale too, with no option to pass:

```svelte
<h1>{m.title({ name: "Ana" })}</h1>
<a href={localizeHref("/about")}>{m.about()}</a>
```

Pass `{ locale }` to a call only to format in a locale other than the current one. While the calling component is mounted, `provide` also keeps `<html>`'s `lang` and `dir` in step with the locale, so a switch in the browser updates both; pass `document: false` for an app embedded in a page it doesn't own. With `layout: "split"`, `$loading` from `const { loading } = useLocale()` is the locale being loaded, and `provide` takes `onLoadError`. `<Message>` from `@thomasfosterau/effect-l10n-svelte/Message.svelte` takes a snippet per markup name the message uses (`{#b}…{/b}`), and the type checker requires exactly those:

```svelte
<Message message={m.visits} params={{ count: 3 }}>
  {#snippet b(children)}<strong>{@render children()}</strong>{/snippet}
</Message>
```

In SvelteKit, the `handle` hook resolves each request's locale from the URL, the cookie or `Accept-Language`, redirects to the URL in that locale, renders the page with that locale current (so `getLocale()` and every message on the server read it) and sets `<html lang="%effect-l10n.lang%" dir="%effect-l10n.dir%">` in `app.html`: `SvelteKit.lang` and `SvelteKit.dir` are the two placeholders, and HTML without them is left unchanged. The universal `reroute` hook renders a localised path such as `/de/ueber-uns` from its canonical route, `/about`:

```ts
// src/hooks.server.ts
import type { Handle } from "@sveltejs/kit/hooks";
import * as SvelteKit from "@thomasfosterau/effect-l10n-svelte/SvelteKit";
import * as server from "../generated/l10n/web/server.js";

export const handle: Handle = SvelteKit.handle(server);
```

```ts
// src/hooks.ts
import type { Reroute } from "@sveltejs/kit/hooks";
import * as SvelteKit from "@thomasfosterau/effect-l10n-svelte/SvelteKit";
import * as runtime from "../generated/l10n/web/runtime.js";

export const reroute: Reroute = SvelteKit.reroute(runtime);
```

A root `+layout.server.ts` returns `{ locale: getLocale() }`, and `+layout.svelte` passes it on with SvelteKit's router:

```svelte
<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";

  let { data, children } = $props();
  const locale = provide({
    initial: data.locale,
    navigate: (href) => goto(href),
    url: () => page.url.href,
  });
</script>
```

`SvelteKit.handle(server, { timeZone })` sets the zone each request's dates and times are in, as [the middleware's option](web.md#the-time-zone) does.

Set `trailingSlash: "ignore"` in the root layout: the runtime's URL for a locale's root is `/de/`, which SvelteKit would otherwise redirect.

## Testing components

`inLocale(runtime, locale, component)` gives a component that renders in a locale, in place of the root layout that calls `provide`, and takes the same props. The locale is only the test's: nothing is written to a cookie or the URL, `setLocale` changes it without a reload, and unmounting restores the runtime's own, so tests in one file can use different locales.

<!-- sample
import { expect } from "vite-plus/test";
-->

```ts
import { withoutIsolates } from "@thomasfosterau/effect-l10n/adapter/Testing";
import { inLocale } from "@thomasfosterau/effect-l10n-svelte/Testing";
import { mount } from "svelte";
import * as runtime from "./generated/l10n/web/runtime.js";
import Page from "./src/routes/+page.svelte";

mount(inLocale(runtime, "de", Page), { target: document.body });
expect(withoutIsolates(document.querySelector("h1")?.textContent ?? "")).toBe("Willkommen, Ana");
```

Testing Library's `render` takes it too. The helpers behind it are in the core library, for tests without a component or with another framework:

- `withLocale(runtime, locale, f)` runs `f`, which may be asynchronous, in a locale and restores the one before.
- `overwriteLocale(runtime, locale)` does the same between a test runner's hooks: it returns the function that restores.
- `withoutIsolates(text)` removes the Unicode isolates a message puts around its placeholders, to compare with a plain string. To have none in the first place, set the web target's [`bidiIsolation`](web.md) to `none`.

With `layout: "split"`, `await loadLocale(locale)` before rendering in it.

## The example

[`examples/sveltekit`](../examples/sveltekit) compiles its messages with the `url` strategy and a localised `/about`, builds with SvelteKit's Node adapter, and runs an end-to-end suite against its production server in `test:unit`: each locale renders on the server, rich text renders, links are localised, and a request in the wrong locale's URL redirects.
