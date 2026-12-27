import { effectL10n } from "@thomasfosterau/effect-l10n-vite/VitePlugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
  plugins: [effectL10n({ output: "virtual" })],
  test: { include: ["*.test.ts"] },
});
