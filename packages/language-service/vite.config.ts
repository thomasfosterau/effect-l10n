import { mergeConfig } from "vite-plus";
import { packageConfig } from "../../vite.package";

export default mergeConfig(
  // The end-to-end tests start tsserver with the plugin, and the language server, from `dist/`.
  packageConfig({ Plugin: "src/Plugin.ts", bin: "src/bin.ts" }, { testsUseBuild: true }),
  {
    run: {
      tasks: {
        "check:package": {
          // The entry tsserver requires is CommonJS, which loads the ESM in `dist/`.
          command: "publint --strict --pack npm && attw --pack . --profile node16",
        },
      },
    },
    test: { testTimeout: 30_000 },
  },
);
