import { effectL10n } from "@thomasfosterau/effect-l10n-unplugin/Rspack";
import { rspack } from "@rspack/core";

const compiler = rspack({
  mode: "production",
  context: import.meta.dirname,
  entry: "./src/main.ts",
  output: { path: `${import.meta.dirname}/dist`, filename: "main.js" },
  module: {
    rules: [
      {
        test: /\.ts$/,
        loader: "builtin:swc-loader",
        options: { detectSyntax: "auto" },
        type: "javascript/auto",
      },
    ],
  },
  plugins: [effectL10n()],
});

const report: Parameters<typeof compiler.run>[0] = (error, stats) => {
  console.log(error ?? stats?.toString({ preset: "errors-warnings", colors: true }));
  if (error !== null || stats?.hasErrors() === true) process.exitCode = 1;
};

if (process.argv.includes("--watch")) compiler.watch({}, report);
else {
  compiler.run((error, stats) => {
    report(error, stats);
    compiler.close(() => undefined);
  });
}
