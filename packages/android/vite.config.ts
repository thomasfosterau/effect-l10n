import { packageConfig } from "../../vite.package";

export default packageConfig(
  {
    index: "src/index.ts",
    AndroidTarget: "src/AndroidTarget.ts",
  },
  { testsUseBuild: true },
);
