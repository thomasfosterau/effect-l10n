# Getting started

You write messages once, in TypeScript. The compiler turns them, with their translations, into code each platform calls. This page takes a project from nothing to a translated message in an app.

You need Node 22.18 or later. The commands below use [Vite+](https://viteplus.dev) (`vp`); with npm, use `npm install` and `npx`.

> [!CAUTION]
> effect-l10n is experimental, and its API will change before 1.0. The core, web and Svelte packages are on npm; the Apple, Android and bundler packages aren't yet.

## 1. Set up the project

In your app's directory:

```sh
vp add -D @thomasfosterau/effect-l10n @thomasfosterau/effect-l10n-web effect
vp exec effect-l10n init --locales en,de
```

`init` chooses [the target](#_4-call-it-from-your-app) by what it finds there: the web, an Xcode project or a Gradle project. For an Apple or Android app, install that target's package in place of the web's. It writes three files:

| File                    | What it is                                           |
| ----------------------- | ---------------------------------------------------- |
| `effect-l10n.config.ts` | The locales, where the messages are, and the targets |
| `src/app.messages.ts`   | A catalog: a module that exports messages            |
| `translations/de.json`  | The German translations, still empty                 |

## 2. Write a message

```ts
// src/app.messages.ts
import * as Message from "@thomasfosterau/effect-l10n/Message";

export const greeting = Message.make("Hello, {$name}!", {
  description: "Greets the signed-in user by name.",
});

export const items = Message.make(
  ".input {$count :integer} .match $count one {{{$count} item}} * {{{$count} items}}",
  { description: "How many items are in the basket." },
);
```

The text is [MessageFormat 2](messageformat.md). A message's ID is the name it is exported under, and its description is for translators. [Authoring](authoring.md) covers the rest, including a [typed builder](authoring.md#building-messages-with-mf) for those who would rather not write the syntax.

## 3. Translate and compile

Fill in the German:

```json
{
  "$schema": "../node_modules/@thomasfosterau/effect-l10n/schema/translations.json",
  "locale": "de",
  "messages": {
    "greeting": "Hallo, {$name}!",
    "items": ".input {$count :integer} .match $count one {{{$count} Artikel}} * {{{$count} Artikel}}"
  }
}
```

```sh
vp exec effect-l10n compile
```

A message without a translation is an error, so that none ships by accident. While you are still translating, [make it a warning](authoring.md#missing-translations-fail-the-build). [Translating](translating.md) is about working with translators, tools and models.

`compile` builds once, and `watch` builds again as you edit. In CI, run `validate`, which writes nothing.

## 4. Call it from your app

### Web

The output is in `generated/l10n/web/`: a function per message, and a small runtime that knows the current locale.

```ts
import * as m from "./generated/l10n/web/messages.js";
import { setLocale } from "./generated/l10n/web/runtime.js";

document.querySelector("h1")!.textContent = m.greeting({ name: "Ana" });
document.querySelector("p")!.textContent = m.items({ count: 3 });

document.querySelector("button")!.onclick = () => setLocale("de");
```

`m.greeting()` without a name doesn't compile. A bundler leaves out the messages a page doesn't use.

Next:

- Choose [where the locale comes from](web.md#the-current-locale): the URL, a cookie, the browser.
- Compile as part of your bundler: [Vite](vite.md), or [webpack, Rspack, esbuild and Next.js](bundlers.md).
- Use the adapter for [Svelte and SvelteKit](adapters.md), or the middleware for [any server](web.md#server-side-rendering).

### iOS and macOS

The output is a String Catalog, which Xcode opens, and Swift that reads it.

```swift
Text(L10n.greeting(name: "Ana"))
Text(L10n.items(count: 3))
```

[The Apple target](apple.md#step-by-step) goes through adding it to an Xcode project or a Swift package.

### Android

The output is string resources, which Android Studio opens, and Kotlin that reads them, for Views and Compose.

```kotlin
Text(L10n.greeting(name = "Ana"))
Text(L10n.items(count = 3))
```

[The Android target](android.md#step-by-step) goes through compiling from Gradle. An app that shares its Compose screens with iOS, the desktop or the web uses [the Compose Multiplatform target](compose.md) instead.

### More than one

A project can list several targets. One repository of messages then serves every app, and each gets the same text, the same plurals and its own native files:

<!-- sample
import { defineConfig } from "@thomasfosterau/effect-l10n/Config";
import { android } from "@thomasfosterau/effect-l10n-android/AndroidTarget";
import { apple } from "@thomasfosterau/effect-l10n-apple/AppleTarget";
import { web } from "@thomasfosterau/effect-l10n-web/WebTarget";
import { rest } from "./rest";
-->

```ts
export default defineConfig({
  // ...
  targets: [web({}), apple({}), android({ kotlin: { package: "com.example.app.l10n" } })],
});
```

[Config](config.md) lists every key.
