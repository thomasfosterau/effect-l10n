import { packageConfig } from "../../vite.package";

export default packageConfig({
  index: "src/index.ts",
  AdapterRuntime: "src/AdapterRuntime.ts",
  ExampleSite: "src/ExampleSite.ts",
});
