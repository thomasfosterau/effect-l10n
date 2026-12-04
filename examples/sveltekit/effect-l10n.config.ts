import { defineConfig } from "@thomasfosterau/effect-l10n/Config";
import { web } from "@thomasfosterau/effect-l10n-web/WebTarget";

export default defineConfig({
  sourceLocale: "en",
  locales: ["en", "de"],
  catalogs: ["src/*.messages.ts"],
  targets: [
    web({
      strategy: ["url", "cookie", "header", "baseLocale"],
      url: { pathnames: { "/about": { de: "/ueber-uns" } } },
    }),
  ],
});
