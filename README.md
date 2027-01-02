# effect-l10n

An [Effect](https://effect.website) library and CLI for internationalisation and localisation: messages authored in TypeScript, written in [Unicode MessageFormat 2](https://messageformat.unicode.org), typed end to end, and compiled to each platform's native format (plain JavaScript for the web, String Catalogs and Swift, `strings.xml` and Kotlin).

> [!CAUTION]
> Experimental and pre-1.0, largely written with Claude Code; the API will change. The core, web and Svelte packages are on npm from 0.1.0; the Apple and Android targets and editor support are not published yet.

## Packages

| Package                                                                     | Contents                                                                                                                                                                                                                                                                                                            |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@thomasfosterau/effect-l10n`](packages/core)                              | The core: the MessageFormat 2 engine (`/messageformat`), the authoring API (root), the compiler (`/compiler`), conversion from other formats (`/interchange`), the framework adapters' shared core (`/adapter`) and the bundler plugins' (`/bundler`), its Node layers (`/node`) and the `effect-l10n` CLI (`/cli`) |
| [`@thomasfosterau/effect-l10n-web`](packages/web)                           | The web target: an ES module per message, a locale runtime with strategies, URL helpers and SSR middleware                                                                                                                                                                                                          |
| [`@thomasfosterau/effect-l10n-apple`](packages/apple)                       | The Apple target: String Catalogs or `.strings` / `.stringsdict`, and typed Swift accessors                                                                                                                                                                                                                         |
| [`@thomasfosterau/effect-l10n-android`](packages/android)                   | The Android target: `strings.xml` with `<plurals>`, and typed Kotlin accessors for Views and Compose; and the Compose Multiplatform target                                                                                                                                                                          |
| [`@thomasfosterau/effect-l10n-svelte`](packages/svelte)                     | The Svelte adapter, with SvelteKit wiring                                                                                                                                                                                                                                                                           |
| [`@thomasfosterau/effect-l10n-vite`](packages/vite)                         | The Vite plugin: compiles messages in Vite, with hot updates, to files or virtual modules                                                                                                                                                                                                                           |
| [`@thomasfosterau/effect-l10n-unplugin`](packages/unplugin)                 | Plugins for webpack, Rspack and esbuild, and a config helper for Next.js                                                                                                                                                                                                                                            |
| [`@thomasfosterau/effect-l10n-interchange`](packages/interchange)           | Exchange formats for translation tools that need a parser: XLIFF 2                                                                                                                                                                                                                                                  |
| [`@thomasfosterau/effect-l10n-language-service`](packages/language-service) | Editor support, as a language server: message errors as you type, previews on hover, completion, and translation status                                                                                                                                                                                             |
| [`effect-l10n-vscode`](packages/vscode)                                     | The VS Code extension: starts the project's language server, and highlights message text                                                                                                                                                                                                                            |
| `@thomasfosterau/effect-l10n-<name>`                                        | Platform targets, each its own package as its milestone starts                                                                                                                                                                                                                                                      |

Install: `vp add @thomasfosterau/effect-l10n effect` (`effect` is a peer).

## More

- [Getting started](docs/getting-started.md), [a MessageFormat 2 primer](docs/messageformat.md), [translating](docs/translating.md) and [moving from another library](docs/migrating.md)
- [Authoring messages, catalogs and translations](docs/authoring.md)
- [The compiler](docs/compiler.md), [the CLI](docs/cli.md), [config](docs/config.md) and [diagnostics](docs/diagnostics.md)
- [Converting messages from other formats](docs/interchange.md)
- [The web target](docs/web.md), its [Vite plugin](docs/vite.md), [plugins for other bundlers](docs/bundlers.md) and [Svelte adapter](docs/adapters.md)
- [Editor support](docs/editor.md)
- [The Apple target](docs/apple.md)
- [The Android target](docs/android.md) and [the Compose Multiplatform target](docs/compose.md)
- [Building a target](docs/targets.md)
- [Design decisions (ADRs)](docs/adr/README.md)
- [Contributing](docs/CONTRIBUTING.md) and [publishing](docs/PUBLISHING.md)
- License: [MIT](LICENSE.md)
