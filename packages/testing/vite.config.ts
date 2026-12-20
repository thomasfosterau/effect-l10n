import { packageConfig } from "../../vite.package";

export default packageConfig(
  {
    index: "src/index.ts",
    AdapterRuntime: "src/AdapterRuntime.ts",
    ExampleSite: "src/ExampleSite.ts",
  },
  { coverage: { statements: 40, branches: 40, functions: 50, lines: 40 } },
);
