import { mergeConfig } from "vite-plus";
import { packageConfig } from "../../vite.package";

export default mergeConfig(
  // The end-to-end tests load the plugin into a tsserver, from `dist/`.
  packageConfig({ Plugin: "src/Plugin.ts" }, { testsUseBuild: true }),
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
