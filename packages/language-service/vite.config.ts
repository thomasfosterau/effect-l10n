import { mergeConfig } from "vite-plus";
import { packageConfig } from "../../vite.package";

export default mergeConfig(
  // The end-to-end tests start the language server from `dist/`.
  packageConfig({ bin: "src/bin.ts", status: "src/status.ts" }, { testsUseBuild: true }),
  { test: { testTimeout: 30_000 } },
);
