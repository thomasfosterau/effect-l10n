import { effectL10n } from "@thomasfosterau/effect-l10n-unplugin/Webpack";
import webpack from "webpack";

const compiler = webpack({
  mode: "production",
  context: import.meta.dirname,
  entry: "./src/main.ts",
  output: { path: `${import.meta.dirname}/dist`, filename: "main.js" },
  // webpack runs TypeScript that only needs its types removed.
  plugins: [effectL10n({ output: "virtual" })],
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
