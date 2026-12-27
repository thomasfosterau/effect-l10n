import { packageConfig } from "../../vite.package";
import { embed } from "./embed";

export default packageConfig(
  { index: "src/index.ts", WebTarget: "src/WebTarget.ts" },
  { plugins: () => [embed()] },
);
