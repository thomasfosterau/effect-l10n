import { recommended as effectTsgo } from "@effect/tsgo/oxlint-presets";
import effect from "@enfect/oxlint";
import { defineConfig } from "vite-plus";

// Auto tracking minus node_modules churn, with the lockfile back so a
// dependency upgrade still invalidates cached tasks.
const cacheInputs = [{ auto: true }, "!node_modules/**", "!coverage/**", "pnpm-lock.yaml"];

const effectTestBlocks = ["it.effect", "it.live", "it.prop", "scoped.effect", "scoped.live"];

export default defineConfig({
  // Each package's `check`, `build`, `check:package` and `test:unit` come from
  // vite.package.ts.
  run: {
    tasks: {
      // Everything CI runs, in order. `vp run ci` locally is the same run.
      ci: {
        command:
          "vp run -r build && vp check && vp run check && vp run test:coverage && vp run -r check:package && pnpm audit --audit-level high",
        cache: false,
      },
      // The `latest` CI leg: only what runs on Node, so the Node-independent
      // gates run once (create's docs/testing.md).
      "ci:node": {
        command: "vp run -r build && vp run -r test:unit && vp run -r check:package",
        cache: false,
      },
      // The type gate: every package's `tsc`, then the root configs. A new
      // package adds its edge here.
      check: {
        command: "tsc --noEmit -p tsconfig.json",
        dependsOn: [
          "@thomasfosterau/effect-l10n#check",
          "@thomasfosterau/effect-l10n-testing#check",
          "@thomasfosterau/effect-l10n-web#check",
          "@thomasfosterau/effect-l10n-apple#check",
          "@thomasfosterau/effect-l10n-android#check",
          "@thomasfosterau/effect-l10n-svelte#check",
          "@thomasfosterau/effect-l10n-vite#check",
          "@thomasfosterau/effect-l10n-unplugin#check",
          "@thomasfosterau/effect-l10n-interchange#check",
          "@thomasfosterau/effect-l10n-language-service#check",
          "effect-l10n-vscode#check",
          "@thomasfosterau/effect-l10n-docs#check",
        ],
        cache: { input: cacheInputs, output: [] },
      },
      // Writes coverage/coverage-final.json, which `fallow audit` reads.
      "test:coverage": {
        command: "vp test run --coverage",
        cache: false,
      },
      fallow: {
        command: "vp exec fallow --summary",
        cache: false,
      },
      // Run by the pre-commit hook.
      "fallow:audit": {
        command: "vp exec fallow audit --base origin/trunk --quiet",
        dependsOn: ["test:coverage"],
        cache: false,
      },
      // alchemy.run.ts, the repository's GitHub settings. Owner-run: it needs
      // an admin GitHub token and the state store's Cloudflare credentials.
      "github:plan": { command: "alchemy plan alchemy.run.ts --stage github", cache: false },
      "github:deploy": { command: "alchemy deploy alchemy.run.ts --stage github", cache: false },
      "changeset:version": {
        command: "changeset version && vp fmt && vp install --lockfile-only",
        cache: false,
      },
      // The release job's publish script (.github/workflows/release.yml), after
      // the build and `check:package` on the same commit: pnpm publishes every
      // public package whose version is not on npm yet, in dependency order,
      // under OIDC trusted publishing; then `changeset git-tag` tags each
      // version not tagged yet and reports the new tags to `changesets/action`
      // through `CHANGESETS_OUTPUT`, which pushes them and creates the GitHub
      // releases. Each public package's `check:package` is a dependency, so
      // its `dist/` is built and checked before pnpm packs it.
      release: {
        command: [
          "vp pm publish -r --access public --no-git-checks -- --ignore-scripts",
          "changeset git-tag",
        ],
        dependsOn: [
          "@thomasfosterau/effect-l10n#check:package",
          "@thomasfosterau/effect-l10n-web#check:package",
          "@thomasfosterau/effect-l10n-svelte#check:package",
          "@thomasfosterau/effect-l10n-language-service#check:package",
        ],
        cache: false,
      },
      // What `release` would publish, without publishing or tagging.
      "release:dry-run": {
        command: "vp pm publish -r --access public --dry-run --no-git-checks -- --ignore-scripts",
        dependsOn: [
          "@thomasfosterau/effect-l10n#check:package",
          "@thomasfosterau/effect-l10n-web#check:package",
          "@thomasfosterau/effect-l10n-svelte#check:package",
          "@thomasfosterau/effect-l10n-language-service#check:package",
        ],
        cache: false,
      },
    },
  },
  // Format with fixes, lint without, so no unverified type-aware autofix lands
  // at commit time.
  staged: {
    "*": ["vp check --fix --no-lint", "vp check --no-fmt --no-error-on-unmatched-pattern"],
  },
  test: {
    projects: ["packages/*"],
    coverage: {
      provider: "istanbul",
      reporter: ["text-summary", "json-summary", "json"],
      reportsDirectory: "./coverage",
      include: ["packages/*/src/**/*.ts"],
      exclude: ["**/*.d.ts", "**/*.test.ts"],
    },
  },
  lint: {
    extends: [effectTsgo, effect.configs.recommended],
    plugins: ["eslint", "typescript", "unicorn", "oxc", "import", "promise", "vitest", "jsdoc"],
    categories: {
      correctness: "error",
      suspicious: "error",
      perf: "error",
    },
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: {
      // `Message.make`, `Catalog.make`, `MessageFunction.make` and `Project.make`
      // build plain values, not services; the rule matches the `make` name alone.
      "effect/no-service-constructor-imports": "off",
      "vite-plus/prefer-vite-plus-imports": "error",
      // `_tag` is Effect's discriminant (tagged errors, Option, Result).
      "eslint/no-underscore-dangle": ["error", { allow: ["_tag"] }],
      // `@since` / `@category` are Effect's doc-comment tags.
      "jsdoc/check-tag-names": ["error", { definedTags: ["since", "category"] }],
      // `@effect/vitest`'s `it` is marked `@stability unstable`; the patched
      // `tsc` already reports it as a suggestion.
      "effecttsgo/unstable-api-usage": "off",
      // Vitest's `expect(value, message)` takes a failure message as its
      // second argument; the rule's default of one argument is Jest's.
      "vitest/valid-expect": ["error", { maxArgs: 2 }],
      "vitest/expect-expect": [
        "error",
        {
          assertFunctionNames: ["expect", "expect*", "assert", "assert.*"],
          additionalTestBlockFunctions: effectTestBlocks,
        },
      ],
      "vitest/no-standalone-expect": ["error", { additionalTestBlockFunctions: effectTestBlocks }],
    },
    overrides: [
      // Entries scaffolded ahead of their milestone hold only a module doc
      // comment until there is API to export.
      {
        files: ["packages/*/src/index.ts", "packages/*/src/*/index.ts"],
        rules: { "unicorn/no-empty-file": "off" },
      },
      // The parser is the engine's hot path: plain loops over a cursor, as
      // its issue (#20) allows, measured rather than mapped. The parser for
      // MessageFormat 1 is built the same way.
      {
        files: [
          "packages/core/src/messageformat/Parser.ts",
          "packages/core/src/interchange/internal/icu.ts",
        ],
        rules: { "effect/imperative-loops": "off", "effect/yield-in-for-loop": "off" },
      },
      // Locale negotiation is inlined into the web runtime, which never imports
      // `effect` (ADR 0003): plain JavaScript, with `Locale` wrapping it.
      {
        files: ["packages/core/src/internal/negotiation.ts"],
        rules: {
          "effect/imperative-loops": "off",
          "effect/no-length-comparison": "off",
          "effect/prefer-array-match": "off",
          "effect/prefer-option-over-null": "off",
          "effect/avoid-native-object-helpers": "off",
          "effect/no-known-value-widening": "off",
        },
      },
      // The framework adapters run in the browser beside the generated
      // runtime and must not import `effect` (ADR 0003, ADR 0012): plain
      // JavaScript over the runtime's API, which returns `undefined` for "none".
      {
        files: [
          "packages/core/src/adapter/**",
          "packages/svelte/src/**",
          "packages/testing/src/AdapterRuntime.ts",
        ],
        rules: {
          "effect/avoid-direct-tag-checks": "off",
          "effect/avoid-untagged-errors": "off",
          "effect/avoid-native-object-helpers": "off",
          "effect/imperative-loops": "off",
          "effect/no-length-comparison": "off",
          "effect/no-runtime-typeof": "off",
          "effect/no-unsafe-dictionary-type": "off",
          "effect/prefer-effect-is": "off",
          "effect/prefer-array-match": "off",
          "effect/prefer-match-over-switch": "off",
          "effect/prefer-option-over-null": "off",
        },
      },
      // The web runtime: emitted into apps, so it never imports `effect`
      // (ADR 0003), and it formats on every render, so it stays plain
      // JavaScript with types over it.
      {
        files: ["packages/web/src/runtime/**"],
        rules: {
          "effect/avoid-direct-json": "off",
          "effect/avoid-native-object-helpers": "off",
          "effect/avoid-non-null-assertion": "off",
          "effect/avoid-try-catch": "off",
          "effect/avoid-untagged-errors": "off",
          "effect/casting-awareness": "off",
          "effect/imperative-loops": "off",
          "effect/no-known-value-widening": "off",
          "effect/no-length-comparison": "off",
          "effect/no-object-parameters": "off",
          "effect/no-runtime-typeof": "off",
          "effect/no-unknown-parameters": "off",
          "effect/no-unknown-returns": "off",
          "effect/no-unsafe-dictionary-type": "off",
          "effect/prefer-array-match": "off",
          "effect/prefer-array-sort": "off",
          "effect/prefer-effect-is": "off",
          "effect/prefer-option-over-null": "off",
          "effect/require-safety-comment-for-type-assertion": "off",
          "effect/use-clock-service": "off",
          // Its types describe what the decoders above a use have checked.
          "typescript/no-unsafe-type-assertion": "off",
          // Lists of a few words, in code whose size matters.
          "unicorn/prefer-set-has": "off",
          // `toSorted` is newer than some browsers apps support.
          "unicorn/no-array-sort": "off",
          "promise/always-return": "off",
        },
      },
      // It imports the runtime as text, through a plugin the linter doesn't run.
      {
        files: ["packages/web/src/internal/{format,runtime}.ts"],
        rules: { "import/namespace": "off" },
      },
      // A VitePress theme loads its stylesheet by importing it.
      {
        files: ["docs/.vitepress/theme/index.ts"],
        rules: { "import/no-unassigned-import": ["error", { allow: ["**/*.css"] }] },
      },
      // Writes a string into generated source.
      {
        files: ["packages/web/embed.ts"],
        rules: { "effect/avoid-direct-json": "off" },
      },
      // The web target's tests drive the plain-JavaScript runtime it emits,
      // whose API returns `undefined` for "none", with native-`Map` browser fakes.
      {
        files: ["packages/web/src/**/*.test.ts"],
        rules: {
          "effect/prefer-option-over-null": "off",
          "effect/avoid-native-object-helpers": "off",
        },
      },
      // It hooks into how Node resolves imports, which Effect has no service for.
      {
        files: ["packages/unplugin/src/internal/loader.ts"],
        rules: { "effect/avoid-node-imports": "off" },
      },
      // webpack's own names and types: a loader's `_module`, and the `Map` in it.
      {
        files: ["packages/unplugin/src/internal/webpack.ts"],
        rules: {
          "effect/avoid-native-object-helpers": "off",
          "eslint/no-underscore-dangle": ["error", { allow: ["_tag", "_module"] }],
        },
      },
      // It marks the environment for the processes Next.js starts from its own.
      {
        files: ["packages/unplugin/src/Next.ts"],
        rules: { "effect/avoid-process-env": "off" },
      },
      // A benchmark file is an entry point: it builds its fixtures before
      // registering the benchmarks that time them.
      {
        files: ["packages/*/bench/**/*.bench.ts"],
        rules: { "effect/effect-run-in-body": "off" },
      },
      // Assertion helpers wrap `expect` and are called from inside test blocks.
      {
        files: ["packages/testing/src/**/*.ts"],
        rules: { "vitest/no-standalone-expect": "off" },
      },
    ],
    // `__golden__/` holds generated target output, checked by its own tests;
    // `examples/` import output a build generates, which isn't committed.
    ignorePatterns: [
      "**/dist/**",
      "coverage/**",
      "**/__golden__/**",
      "examples/**",
      "packages/core/.e2e/**",
      "packages/android/.e2e/**",
      "packages/vite/.e2e/**",
      "packages/unplugin/.e2e/**",
      // Written from the pages by the docs' `check`.
      "docs/.samples/**",
      "docs/samples/generated/**",
      "docs/.vitepress/cache/**",
    ],
    options: {
      typeAware: true,
      typeCheck: true,
      denyWarnings: true,
    },
  },
  fmt: {
    // `__golden__/` holds committed target output, compared byte for byte;
    // `__conformance__/` holds the MF2 test suite, copied verbatim. The JSON
    // Schema and the config reference are generated by their tests.
    ignorePatterns: [
      "packages/core/schema/**",
      "docs/config.md",
      "docs/.samples/**",
      "docs/samples/generated/**",
      "docs/.vitepress/cache/**",
      "**/__conformance__/**",
      "**/dist/**",
      "coverage/**",
      "**/__golden__/**",
      "CHANGELOG.md",
      ".changeset/*.md",
    ],
    sortPackageJson: true,
  },
});
