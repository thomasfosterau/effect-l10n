// The project whose output the pages' samples import.
import { defineConfig } from "@thomasfosterau/effect-l10n/Config";
import { web } from "@thomasfosterau/effect-l10n-web/WebTarget";

export default defineConfig({
  sourceLocale: "en",
  locales: ["en", "de"],
  catalogs: ["src/*.messages.ts"],
  targets: [web({ layout: "split", strategy: ["url", "cookie", "baseLocale"] })],
  severities: { "missing-translation": "off" },
});
