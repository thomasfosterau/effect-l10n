// The Vite+ configuration every package shares; each
// `packages/<name>/vite.config.ts` instantiates it.
import { defineConfig, type Plugin } from "vite-plus";

// The lockfile is added back so a dependency bump reruns cached tasks.
const cacheInputs = [{ auto: true }, "!node_modules/**", "!dist/**", "../../pnpm-lock.yaml"];

// Siblings are consumed through their `exports`, i.e. `dist/`, so tasks build
// workspace dependencies first.
const siblingBuild = { task: "build", from: "dependencies" } as const;

interface CoverageThresholds {
  readonly statements: number;
  readonly branches: number;
  readonly functions: number;
  readonly lines: number;
}

interface Options {
  readonly build: string;
  readonly check: string;
  readonly testsUseBuild: boolean;
  readonly coverage: CoverageThresholds;
  readonly plugins: () => Array<Plugin>;
}

const defaults: Options = {
  build: "vp pack",
  check: "tsc --noEmit -p tsconfig.json",
  testsUseBuild: false,
  coverage: { statements: 85, branches: 70, functions: 80, lines: 85 },
  plugins: () => [],
};

/**
 * `entry`: `vp pack` entries by output path under `dist/`, one per `exports`
 * subpath. `options.build` or `options.check` replaces that command, for a
 * package whose framework has its own packager or checker.
 * `options.testsUseBuild`: the tests run the package's own `dist/` (such as
 * a CLI's end-to-end tests), so `test:unit` builds it first.
 * `options.plugins`: Vite plugins for the tests and for `vp pack`.
 */
export const packageConfig = (
  entry: Readonly<Record<string, string>> = { index: "src/index.ts" },
  options: Partial<Options> = {},
) => {
  const { build, check, testsUseBuild, coverage, plugins } = { ...defaults, ...options };
  return defineConfig({
    plugins: plugins(),
    run: {
      tasks: {
        check: {
          command: check,
          dependsOn: [siblingBuild],
          cache: { input: cacheInputs, output: [] },
        },
        build: {
          command: build,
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
          dependsOn: testsUseBuild ? ["build"] : [siblingBuild],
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
      plugins: plugins(),
    },
    test: {
      include: ["src/**/*.test.ts"],
      coverage: { thresholds: coverage },
    },
  });
};
