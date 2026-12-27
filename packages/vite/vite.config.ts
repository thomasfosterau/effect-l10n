import { mergeConfig } from "vite-plus";
import { packageConfig } from "../../vite.package";

export default mergeConfig(
  packageConfig({
    index: "src/index.ts",
    VitePlugin: "src/VitePlugin.ts",
  }),
  {
    test: {
      // Node loads the scratch projects' catalogs, which must meet the same
      // copy of the core that the plugin has.
      server: { deps: { external: [/\/packages\/core\/dist\//] } },
      testTimeout: 30_000,
    },
  },
);
