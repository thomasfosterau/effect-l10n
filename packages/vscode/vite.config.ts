import { mergeConfig } from "vite-plus";
import { packageConfig } from "../../vite.package";

export default mergeConfig(packageConfig({}, { build: "vp build" }), {
  run: {
    tasks: {
      "check:package": {
        // It is a VS Code extension, so it has no entry points for npm to check.
        command: "publint --strict --pack npm",
      },
    },
  },
  // VS Code installs no dependencies, so everything but its own API is in the
  // one file, and Vite lists the licences of what it bundled beside it.
  build: {
    ssr: "src/extension.ts",
    target: "node22",
    minify: true,
    rolldownOptions: { external: ["vscode"] },
    license: { fileName: "licenses.md" },
  },
  ssr: { noExternal: true },
});
