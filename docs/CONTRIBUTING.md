# Contributing

## Workflow

- Branch off `trunk` and open a pull request into `trunk`; never commit to `trunk` directly. Open a draft PR as soon as you start. Squash-merge with a conventional prefix (`feat:`, `fix:`, `docs:`, `chore:`). Rebase onto `origin/trunk` rather than merging it in.
- File an issue for anything you notice that is out of scope, and keep issue bodies evergreen: edit the body as understanding improves rather than appending comments.
- A new design decision gets an [ADR](adr/README.md).
- Dependabot keeps dependencies current. Its `toolchain` group needs hand edits, made in a PR from a new branch started from Dependabot's head (never push to a `dependabot/*` branch, which stops it rebasing; it closes its own PR once yours merges): run `vp dlx --package=vite-plus@<v> vp migrate --no-interactive` to re-pin `vite` and `vitest`, move `typescript` / `@typescript/native` only to a pair the new `@effect/tsgo` supports (see the catalog comment), and bump the devcontainer image tag to the new `vite-plus`.

## Toolchain

[Vite+](https://viteplus.dev) (`vp`) manages Node and pnpm and runs every task. `vp install` installs dependencies, the git hooks and, through `prepare`, the Effect-patched native `tsc` and oxlint; don't install with `--ignore-scripts`, or the type gate runs without the Effect diagnostics. In your editor, use the workspace TypeScript so the `@effect/language-service` plugin loads.

| Command                   | What it does                                                                           |
| ------------------------- | -------------------------------------------------------------------------------------- |
| `vp check`                | Format (Oxfmt) and lint (Oxlint with the Effect presets, type-aware)                   |
| `vp run check`            | Type gate: every package's `tsc`, then the root configs                                |
| `vp run -r test:unit`     | Unit tests; `vp test run -u` rewrites snapshots and golden files                       |
| `vp run -r build`         | `vp pack` → each package's `dist/`                                                     |
| `vp run -r check:package` | publint and attw over what each package would publish                                  |
| `vp run ci`               | Everything CI runs, in order (`pnpm audit` needs the network)                          |
| `vp run fallow:audit`     | Fallow on your change (dead code, boundaries, complexity); the pre-commit hook runs it |

The pre-commit hook runs `vp staged` (format, then lint) and then `vp run fallow:audit`, which writes the coverage map and fails on findings the change introduces against `origin/trunk`. [Fallow](https://docs.fallow.tools) is a guide, not dogma; trace before deleting "unused" code (`vp exec fallow dead-code --trace <file>:<export>`). Its boundary zones in `.fallowrc.json` enforce the import direction `messageformat` ← `interchange` and root ← `compiler` ← `node` ← `cli` ← separate packages, with `bundler` beside `node`.

Every external version lives in the `pnpm-workspace.yaml` catalog; never edit one in a `package.json`. Commit the regenerated `pnpm-lock.yaml`.

## Coding guidelines

- **Effect.** Use Effect v4 idioms throughout and strongly prefer Effect's own modules (`Array`, `Option`, `Match`, `Schema`, `FileSystem`, …) over hand-rolled equivalents; convert existing code where practical. Exceptions: non-Effect APIs (adapt them at the edge) and hot paths where measured performance needs plain code. Read the installed package (`node_modules/effect`: `AGENTS.md`, `ai-docs/`, typings, source) rather than guessing an API.
  - Import modules as namespaces (`import * as Effect from "effect/Effect"`), never from the `effect` barrel, each under its own name, with the native globals through `globalThis`.
  - Errors are `Schema.TaggedError` classes; data crossing a boundary is decoded with a `Schema`; I/O goes through `FileSystem` / `Path`, provided at the edge, so library code stays platform-neutral.
  - A failure family is one `Schema.TaggedError` with a tagged `reason` (`CompileError`), handled with `Effect.catchReason`; findings are `Diagnostic`s whose `reason` is one of the `Reason` union. Build such unions with `Schema.Union([...]).pipe(Schema.toTaggedUnion("_tag"))` and tell members apart with its `guards`, `isAnyOf` or `match`, not `instanceof`.
  - A string union that is also iterated at run time is a `Schema.Literals`, read through `.literals`, never a type plus a parallel array.
  - `Effect.fn("Module.name")` for exported effectful functions and per-target or per-phase work worth a span; `Effect.fnUntraced` for internals and hot paths; `Effect.gen` only inline (a layer's body, an effect value). Read one service with `Service.use` / `useSync` rather than a generator.
  - Nothing a target emits for the web imports `effect` ([ADR 0003](adr/0003-effect-at-build-time-only.md)), so the code it inlines (`packages/web/src/runtime/`) and the Swift it emits stay plain. The modules in `packages/web/src/runtime/` are ordinary TypeScript that `packages/web/embed.ts` turns into the emitted `.js` and `.d.ts` when the package is built or tested; an export tagged `@internal` is only for the modules there to share and isn't exported from the emitted file, and `generated.d.ts` declares what the target writes for each project. The MessageFormat parser keeps its cursor loops: they measure about ten times faster than the `Array` equivalent. `effect` is always a peer, never a dependency.
- **Exports** follow Effect's layout: one PascalCase module per concept, re-exported as a namespace from its entry's `index.ts` (`export * as Message from "./Message.ts"`) and importable through its own PascalCase subpath (`./Message`). The layer entries (`./messageformat`, `./compiler`, `./node`, `./cli`) are lowercase directories with their own `index.ts`.
- **Lint** findings are fixed in code; a rule is relaxed only in `vite.config.ts`, with its reason.
- **Comments.** A file-level comment only for real context, in under 50 words; doc comments where they add to IntelliSense (Effect's `@since` / `@category` tags); inline comments only for what the code can't say. No references to issues, PRs or history.
- **Tests** follow the shared [testing policy](https://github.com/thomasfosterau/create/blob/trunk/docs/testing.md), sit beside the code as `src/**/*.test.ts` and import from `vite-plus/test`, or `@effect/vitest` for Effect code (`it.effect`, `it.layer`, `it.prop`). Test logic and edge cases, not what the type system checks. Assert on tagged errors, not messages. Parsers and serialisers get a round-trip property (`it.prop`). `packages/core/src/messageformat/Fuzz.test.ts` feeds the message parser seeded mutations of valid input and lists the seeds that fail: run it for longer after changing the parser or serializer (`FUZZ_RUNS=20000`). A bug it finds gets a test of its own. Target output is checked with golden-file trees from `@thomasfosterau/effect-l10n-testing`, and against the reference formatter with [the compiler's test kit](targets.md#testing-it). `examples/vite` and `examples/nextjs` run in Chromium: `vp exec playwright install chromium` in either, or name one with `CHROMIUM_PATH`.

## Documentation

The pages in `docs/` are plain Markdown that reads the same on GitHub and on the site ([ADR 0028](adr/0028-documentation-site.md)). From `docs/`, `vp run dev` serves the site as you edit, `vp run build` builds it and fails on a dead link, and `vp run check` type-checks the samples. A new page goes in the sidebar in `docs/.vitepress/config.ts`.

- A `ts` or `js` sample is a module of its own. Put what the page leaves out in a comment that starts `<!-- sample` just before it; `docs/internal/samples.ts` says how. A sample can import the messages and the web output of `docs/samples/`.
- `docs/config.md` is generated: describe a config or option key with `annotateKey` in its schema, then run `vp test run -u` in `docs/`.
- The API reference comes from the modules' doc comments when the site is built.

## Adding a package

Code that needs nothing beyond `effect` and `@effect/platform-node-shared` joins `packages/core` as a new subpath ([ADR 0013](adr/0013-node-code-in-core.md)): a directory under `src/` with an `index.ts`, its `exports` entry, its `vp pack` entry in `packages/core/vite.config.ts`, and a zone and rule in `.fallowrc.json`. Code that brings another dependency is a separate package, `@thomasfosterau/effect-l10n-<name>` in `packages/<name>` ([ADR 0007](adr/0007-single-core-package.md)): copy `packages/testing`'s shape with `packages/core`'s published metadata, keep it `"private": true` until its first public API, and add its row to the README, its `#check` edge on the root `check` task and its zone in `.fallowrc.json`.

## Before pushing

Run `vp run ci` (or `vp run -r build`, `vp check`, `vp run check`, `vp run -r test:unit`, `vp run -r check:package` one at a time; build first, because the type-aware lint resolves sibling packages through their `dist/`). CI ([ci.yml](../.github/workflows/ci.yml)) runs `vp run ci` on Node `lts` and `vp run ci:node` (the builds, suites and package checks) on `latest`, with no secrets; the dev container builds only when its inputs change. Workflows pin each action to a full commit SHA with its version in a comment (`uses: actions/checkout@<sha> # v7.0.1`); Dependabot updates both.

## Dependencies

Dependabot ([dependabot.yml](../.github/dependabot.yml)) opens every update weekly, on Wednesday morning Melbourne time: the named runtime sets (`effect` and the like) each in one PR, and every other development dependency in the single `toolchain` group. Security updates skip the schedule and open as soon as an advisory lands, one PR each. Vite+ selects Node.js from `.node-version` (`lts/*`, because Dependabot rejects a bare `lts` and then opens no npm updates) and pnpm from `packageManager`; pnpm's own switching is off (`runtimeOnFail` / `pmOnFail`), so one version of each is installed and used. `packageManager` also pins pnpm with the SHA-512 of its `pnpm` npm tarball, and Vite+ fails on a mismatch. From pnpm 12 the executable is in the `@pnpm/exe.*` platform package, which the pin does not cover: Vite+ checks that against the registry's `dist.integrity`. After changing the version, print the new pin with `vp pm view pnpm@<v> dist.integrity | cut -d- -f2 | base64 -d | od -An -v -tx1 | tr -d ' \n'` and write it as `pnpm@<v>+sha512.<hex>`.

## Changesets

Every change to a published package's behaviour or its `.d.ts` (doc comments included, as a `patch`) needs a changeset: `vp exec changeset`. Docs-, CI- and tooling-only changes need none, and neither does a package that is still `private`. Never version or publish by hand: the Release workflow runs `vp run release` (`vp run release:dry-run` shows what it would publish); see [PUBLISHING.md](PUBLISHING.md).

All packages version together: `.changeset/config.json` puts every `@thomasfosterau/*` package in one `fixed` group, so each release gives them all the same version. A package marked `private` is left out until it is made public, then joins at the group's version.
