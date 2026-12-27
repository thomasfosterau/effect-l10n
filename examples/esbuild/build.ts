import { effectL10n } from "@thomasfosterau/effect-l10n-unplugin/Esbuild";
import { type BuildOptions, build, context } from "esbuild";

const options: BuildOptions = {
  absWorkingDir: import.meta.dirname,
  entryPoints: ["src/main.ts"],
  bundle: true,
  minify: true,
  outdir: "dist",
  logLevel: "info",
  plugins: [effectL10n({ output: "virtual" })],
};

if (process.argv.includes("--watch")) await (await context(options)).watch();
else await build(options);
