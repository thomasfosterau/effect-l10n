import { mergeConfig } from "vite-plus";
import { packageConfig } from "../../vite.package";

export default mergeConfig(
  packageConfig({
    index: "src/index.ts",
    Esbuild: "src/Esbuild.ts",
    Next: "src/Next.ts",
    Rspack: "src/Rspack.ts",
    Webpack: "src/Webpack.ts",
  }),
  {
    test: {
      // Node loads the scratch projects' catalogs, which must meet the same
      // copy of the core that the plugins have.
      server: { deps: { external: [/\/packages\/core\/dist\//] } },
      testTimeout: 30_000,
    },
  },
);
