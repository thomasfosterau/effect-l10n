import { defineConfig } from "../../../Config";
import { debug } from "../../../compiler/Debug";

export default defineConfig({
  sourceLocale: "en",
  locales: ["en", "de"],
  catalogs: ["src/**/*.messages.ts"],
  targets: [debug({})],
});
