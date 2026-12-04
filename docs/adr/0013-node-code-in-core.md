# 0013. Node code joins the core package

- **Status:** Accepted
- **Date:** 2026-12-04
- **Supersedes in part:** [0007](0007-single-core-package.md) (the separate-package rule)

## Context

[ADR 0007](0007-single-core-package.md) kept the core package platform-neutral: code that wires in a platform layer, such as the compiler's Node layers (`effect-l10n-node`) and the `effect-l10n` binary (`effect-l10n-cli`), got its own package. Those two packages need nothing beyond `effect` and `@effect/platform-node-shared`, and the CLI needs the Node layers, so a consumer installs three packages to run one command, and the build orders three releases that always move together. The owner's decision:

> As a general rule, everything should go into core UNLESS it needs additional dependencies besides Effect and @effect/platform-node-shared.

## Decision

**The separate-package rule is about dependencies only.** Code joins `@thomasfosterau/effect-l10n` as a subpath unless it needs a dependency other than `effect` and `@effect/platform-node-shared`. Being platform-specific is no longer a reason for a separate package. `@effect/platform-node-shared` is a dependency of the core package, and its `effect` peer floor (`^4.1.2`) is the core's.

**The Node layers and the CLI are core subpaths**, after `compiler` in the import direction, each with its own boundary zone:

| Entry                              | Source                    | Contents                                                            |
| ---------------------------------- | ------------------------- | ------------------------------------------------------------------- |
| `@thomasfosterau/effect-l10n/node` | `packages/core/src/node/` | `NodeCompiler`: the compiler's Node layer and the Promise `compile` |
| `@thomasfosterau/effect-l10n/cli`  | `packages/core/src/cli/`  | The `effect-l10n` command tree; `cli/bin.ts` is the package's `bin` |

The direction is `messageformat` ← root ← `compiler` ← `node` ← `cli`. Code that is platform-neutral stays out of `node` and `cli`: the config overrides the CLI and the Node layer share (`cwd`, `config`, `outDir`, `targets`) are `Compiler.layerFromConfig` in `compiler`.

A module that imports `@effect/platform-node-shared` stays out of the root and `compiler` entries, so a consumer that bundles them for another runtime never pulls in Node.

## Consequences

- One install gives the authoring API, the compiler, its Node layers and the `effect-l10n` binary.
- The core package declares `bin` and lists `dist/cli/bin.js` under `sideEffects`; its engines floor is Node 22.18, which the module loader already needed.
- The core's own tests cover the CLI against the debug target only: the core can't depend on the web or Apple targets, which depend on it. Their end-to-end runs through the binary belong in those packages' tests.
- The web and Apple targets also need nothing beyond `effect`, so under this rule they are candidates to join the core; that move is its own change.
