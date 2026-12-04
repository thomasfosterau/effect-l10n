import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite-plus";
import { packageConfig } from "../../vite.package";

// `svelte-package` builds `dist/` (`.svelte` files ship as source, as Svelte
// libraries do), and `svelte-check` type-checks them beside `tsc`.
export default defineConfig({
  ...packageConfig(undefined, {
    build: "svelte-package -i src -o dist",
    check:
      "tsc --noEmit -p tsconfig.json && svelte-check --tsconfig tsconfig.json --fail-on-warnings",
  }),
  plugins: [svelte()],
  // Only the tests use Vite here: they mount components in happy-dom with
  // Svelte's client build. Server rendering is the SvelteKit example's test.
  resolve: { conditions: ["browser"] },
});
