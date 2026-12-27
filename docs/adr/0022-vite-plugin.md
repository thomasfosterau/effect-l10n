# 0022. The Vite plugin: files on disk or virtual modules

- **Status:** Accepted
- **Date:** 2026-12-27

## Context

A Vite app has to run `effect-l10n watch` beside its dev server, and an edited message reaches the page only through files the watcher writes. A plugin can compile inside Vite and update just the modules that changed. The owner chose to support both ways an app can import the output: files on disk, which every tool can read, and virtual modules, which leave nothing generated in the project.

Virtual modules have two problems. TypeScript can't type a module that isn't on disk, and an ambient `declare module` can't import another by a relative path. And the runtime's own `import()` caches a module's imports for the life of the process, which is why the CLI's `watch` starts a process for each build (`ModuleLoader`).

## Decision

**One package, `@thomasfosterau/effect-l10n-vite`, with one plugin.** It is separate because it depends on Vite ([0013](0013-node-code-in-core.md)). Vite is a peer, `^8.0.0`: the first version on Rolldown, and the only one it is tested on.

**`output: "disk"` is the default**, and runs the compiler's `build`. `output: "virtual"` runs `check` and serves each emitted file as `virtual:effect-l10n/<path>`. The paths are the same as on disk, so an app changes only the prefix to switch.

**One generated declaration file types the virtual modules.** It holds the target's own `.d.ts` files as ambient modules, with their relative imports rewritten to the virtual names. It is the only file `virtual` writes.

**Vite's module runner loads the project**, through a `ModuleLoader` layer over `runnerImport`. It runs a module's imports afresh and reports them, so the plugin knows which files matter and loads only what an edit touched. The API is marked experimental in Vite, and its use is confined to `internal/loader.ts`.

**The dev server survives errors; a build doesn't.** In development the last good output is served and the findings go to Vite's overlay. Vite clears the overlay on any update, so the plugin shows a remaining error again after each one.

## Consequences

- The plugin builds one target, `web` by default. Native targets stay with the CLI.
- There are two paths from the compiler to the app, and both are tested in builds and in a browser.
- `examples/vite`'s test needs Chromium, so CI installs it.
- The unplugin for other bundlers can share `internal/session.ts` and `internal/virtual.ts` once the session is given its module loader, the one part that is Vite's.
