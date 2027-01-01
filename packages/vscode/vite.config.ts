import { mergeConfig } from "vite-plus";
import { packageConfig } from "../../vite.package";

export default mergeConfig(packageConfig({}, { build: "vp build" }), {
  run: {
    tasks: {
      "check:package": {
        // It is a VS Code extension, so it has no entry points for npm to check.
        command: "publint --strict --pack npm",
      },
      // `vsce` can't read the workspace's `catalog:` versions, so it packages
      // what pnpm has packed.
      vsix: {
        command: [
          "node -e \"fs.rmSync('.pack', { recursive: true, force: true }); fs.mkdirSync('.pack')\"",
          "vp pm pack --out .pack/extension.tgz",
          "tar -xzf .pack/extension.tgz -C .pack",
          "cd .pack/package && vp dlx --package=@vscode/vsce@4.1.1 vsce package --no-dependencies --out ../effect-l10n.vsix",
        ],
        dependsOn: ["build"],
        cache: false,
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
