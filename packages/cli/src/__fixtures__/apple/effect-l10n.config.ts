import { defineConfig } from "@thomasfosterau/effect-l10n/Config";
import { apple } from "@thomasfosterau/effect-l10n-apple/AppleTarget";

export default defineConfig({
  sourceLocale: "en",
  locales: ["en", "de"],
  catalogs: ["l10n/**/*.messages.ts"],
  targets: [apple({})],
});
