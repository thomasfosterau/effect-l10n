import { describe, expect, it } from "vite-plus/test";
import { samples } from "./samples";

const page = `# A page

<!-- sample
import { m } from "./m";
-->

\`\`\`ts
m();
\`\`\`

- In a list:

  <!-- sample
const rest = {};
export const all = {
// sample
};
  -->

  \`\`\`ts
  // ...
  one: 1,
  \`\`\`

\`\`\`sh
not a sample
\`\`\`

\`\`\`js
// src/a.config.js, built with an option
export default {};
\`\`\`
`;

describe("samples", () => {
  it("puts what the page leaves out around each sample, and names its file", () => {
    expect(samples(page)).toEqual([
      { file: "sample-1.ts", code: 'import { m } from "./m";\nm();\n' },
      {
        file: "sample-2.ts",
        code: "const rest = {};\nexport const all = {\n  ...rest,\n  one: 1,\n};\n",
      },
      {
        file: "src/a.config.js",
        code: "// src/a.config.js, built with an option\nexport default {};\n",
      },
    ]);
  });
});
