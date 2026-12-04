# @thomasfosterau/effect-l10n

The core of [effect-l10n](https://github.com/thomasfosterau/effect-l10n): everything that needs no dependency beyond `effect` and `@effect/platform-node-shared`, one subpath export per layer, and the `effect-l10n` binary.

> [!CAUTION]
> Experimental and pre-1.0; scaffolded ahead of milestones M1–M3, so nothing is exported or published yet.

| Entry                                       | Contents                                                                                                                                                                                             | Milestone |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `@thomasfosterau/effect-l10n/messageformat` | The Unicode MessageFormat 2 engine: data model as a `Schema`, parser with source spans and tagged errors, validation, parameter type inference, reference formatter                                  | M1        |
| `@thomasfosterau/effect-l10n`               | The authoring API: locales (BCP 47, negotiation, fallback), `Message.make`, catalogs and message IDs, translations, `defineConfig`                                                                   | M2        |
| `@thomasfosterau/effect-l10n/compiler`      | The `Compiler` service, the `Target` plugin interface, the IR and its lowering passes, diagnostics                                                                                                   | M3        |
| `@thomasfosterau/effect-l10n/node`          | `NodeCompiler`: the compiler's Node layer, and a Promise `compile({ cwd })` for build scripts                                                                                                        | M3        |
| `@thomasfosterau/effect-l10n/cli`           | The `effect-l10n` command line (`init`, `compile`, `watch`, `validate`), run by the package's `effect-l10n` bin; see [the CLI](https://github.com/thomasfosterau/effect-l10n/blob/trunk/docs/cli.md) | M8        |

Imports point one way: `messageformat` ← root ← `compiler` ← `node` ← `cli` ([ADR 0007](https://github.com/thomasfosterau/effect-l10n/blob/trunk/docs/adr/0007-single-core-package.md), [ADR 0013](https://github.com/thomasfosterau/effect-l10n/blob/trunk/docs/adr/0013-node-code-in-core.md)).

License: [MIT](https://github.com/thomasfosterau/effect-l10n/blob/trunk/LICENSE.md)
