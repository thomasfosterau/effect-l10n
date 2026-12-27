# 0026. Plugins for other bundlers share one session

- **Status:** Accepted
- **Date:** 2026-12-27

## Context

[ADR 0022](0022-vite-plugin.md) gave Vite a plugin that compiles messages inside the bundler. webpack, Rspack, esbuild and Next.js apps still run the CLI beside theirs. The owner chose one new package for all four, which shares its core with the Vite plugin and depends on [unplugin](https://unplugin.unjs.io).

The four differ in what they allow. Turbopack, Next.js's default, has no plugins. esbuild doesn't say which files changed. unplugin doesn't let an esbuild plugin report an error before a build or watch a directory. And Node's `import()` keeps a module for the life of the process, where Vite's module runner doesn't.

## Decision

**The shared core is a subpath of the core package, `@thomasfosterau/effect-l10n/bundler`**, because it needs no other dependency ([0013](0013-node-code-in-core.md)). It holds the session, which compiles the project and knows what it was built from, and the virtual modules. Each plugin gives the session its own way to run a module.

**`@thomasfosterau/effect-l10n-unplugin` has an entry for each: `./Webpack`, `./Rspack`, `./Esbuild` and `./Next`.** Each bundler is an optional peer. The options are the Vite plugin's.

**A session decides for itself whether to build.** `refresh` compares the modification time and size of every file the project is made of with the last build's. The bundler only has to say that something happened.

**Modules load through Node's `import()` with a hook** (`module.registerHooks`) that gives the project's own modules new URLs each time and notes which files they are. Packages keep their URLs, so there is one copy of `effect` and of the core.

**webpack and Rspack go through unplugin; esbuild uses its own plugin API.** Next.js gets a config helper that writes files to disk and watches the project itself, the same way under Turbopack and webpack.

## Consequences

- Catalogs load as Node loads TypeScript, as they do in the CLI: relative imports need their extension, and `tsconfig.json` paths don't apply. Vite's plugin is more lenient.
- Each edit to a module leaves the old one in memory until the dev server stops.
- Next.js has no virtual modules, and shows errors in the terminal, not in its overlay.
- CI builds and runs an example for each, Next.js with both bundlers.
