import { describeSite } from "@thomasfosterau/effect-l10n-testing/ExampleSite";

describeSite({
  command: "node",
  args: () => ["build"],
  cwd: import.meta.dirname,
});
