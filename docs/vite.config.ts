import { defineConfig } from "vite-plus";

// The pages and samples read the packages' `dist/`.
const packages = { task: "build", from: "dependencies" } as const;

export default defineConfig({
  run: {
    tasks: {
      dev: { command: "vitepress dev", dependsOn: [packages], cache: false },
      build: { command: "vitepress build", dependsOn: [packages], cache: false },
      check: {
        command: [
          "effect-l10n compile --cwd samples",
          "node check.ts",
          "tsc --noEmit -p tsconfig.json",
          "tsc --noEmit -p tsconfig.samples.json",
        ],
        dependsOn: [packages],
        cache: false,
      },
      "test:unit": { command: "vp test run", dependsOn: [packages], cache: false },
    },
  },
  test: { include: ["internal/*.test.ts"] },
});
