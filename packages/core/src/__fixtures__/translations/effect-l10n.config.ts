import { defineConfig } from "../../Config";

export default defineConfig({
  sourceLocale: "en",
  locales: ["en", "de"],
  layers: ["de-x-informal"],
  catalogs: ["src/*.messages.ts"],
  translations: { format: "json", dir: "translations" },
});
