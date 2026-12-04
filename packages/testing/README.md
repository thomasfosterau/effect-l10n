# @thomasfosterau/effect-l10n-testing

Test helpers shared by the workspace. Private: add it as `"@thomasfosterau/effect-l10n-testing": "workspace:*"` in `devDependencies`; never published.

- `expectGoldenTree(tree, directory)` compares an emitted file tree (relative POSIX paths to file text) with the committed snapshots under `directory`. Run it inside `it.effect` with the exported `layer` (Node `FileSystem` and `Path`). `vp test run -u` rewrites the snapshots; a committed file the tree no longer emits fails until deleted.

`src/golden.test.ts` is the worked example.

- `memoryLayer(files)` is an in-memory `FileSystem` holding `files` (absolute paths to their text), built fresh for each layer build: it reads, writes, lists, globs, stats and removes, which covers the compiler and the CLI. `src/memory.test.ts` shows it.
- `@thomasfosterau/effect-l10n-testing/AdapterRuntime` is a stand-in for the generated web runtime and `server.js`, with two messages, for the framework adapters' tests. It imports nothing.
