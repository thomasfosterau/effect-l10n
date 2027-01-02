import { packageConfig } from "../../vite.package";

export default packageConfig(
  {
    index: "src/index.ts",
    AndroidTarget: "src/AndroidTarget.ts",
    ComposeTarget: "src/ComposeTarget.ts",
  },
  { testsUseBuild: true },
);
