// The Vite+ configuration every package shares; each
// `packages/<name>/vite.config.ts` instantiates it.
import { defineConfig } from "vite-plus";

// The lockfile is added back so a dependency bump reruns cached tasks.
const cacheInputs = [{ auto: true }, "!node_modules/**", "!dist/**", "../../pnpm-lock.yaml"];

// Siblings are consumed through their `exports`, i.e. `dist/`, so tasks build
// workspace dependencies first.
const siblingBuild = { task: "build", from: "dependencies" } as const;

/**
 * `entry`: `vp pack` entries by output path under `dist/`, one per `exports`
 * subpath. `testsUseBuild`: the tests run the package's own `dist/` (such
 * as a CLI's end-to-end tests), so `test:unit` builds it first.
 */
export const packageConfig = (
  entry: Readonly<Record<string, string>> = { index: "src/index.ts" },
  options: { readonly testsUseBuild?: boolean } = {},
) =>
  defineConfig({
    run: {
      tasks: {
        check: {
          command: "tsc --noEmit -p tsconfig.json",
          dependsOn: [siblingBuild],
          cache: { input: cacheInputs, output: [] },
        },
        build: {
          command: "vp pack",
          dependsOn: [siblingBuild],
          cache: { input: cacheInputs, output: ["dist/**"] },
        },
        // Lints what npm would receive. `npm pack` avoids a pnpm self-switch.
        "check:package": {
          command: "publint --strict --pack npm && attw --pack . --profile esm-only",
          dependsOn: ["build"],
          cache: { input: cacheInputs, output: [] },
        },
        "test:unit": {
          command: "vp test run",
          dependsOn: options.testsUseBuild === true ? ["build"] : [siblingBuild],
          cache: { input: cacheInputs, output: [] },
        },
      },
    },
    pack: {
      entry: { ...entry },
      format: ["esm"],
      platform: "neutral",
      dts: true,
      clean: true,
      // `dist/` mirrors `src/`, so a type a consumer's declarations infer is
      // named from its module's own subpath rather than a hashed chunk.
      unbundle: true,
    },
    test: {
      include: ["src/**/*.test.ts"],
      passWithNoTests: true,
    },
  });
