import { packageConfig } from "../../vite.package";

export default packageConfig(
  { index: "src/index.ts", Cli: "src/Cli.ts", bin: "src/bin.ts" },
  // The end-to-end tests run the built binary.
  { testsUseBuild: true },
);
