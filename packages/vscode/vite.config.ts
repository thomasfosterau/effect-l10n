import { mergeConfig } from "vite-plus";
import { packageConfig } from "../../vite.package";

export default mergeConfig(packageConfig({ extension: "src/extension.ts" }), {
  run: {
    tasks: {
      "check:package": {
        // It is a VS Code extension, so it has no entry points for npm to check.
        command: "publint --strict --pack npm",
      },
    },
  },
  pack: {
    // VS Code installs no dependencies, so everything but its own API is in the one file.
    platform: "node",
    deps: { alwaysBundle: [/.*/], neverBundle: ["vscode"], onlyBundle: false },
    fixedExtension: false,
    unbundle: false,
    dts: false,
    minify: true,
  },
});
