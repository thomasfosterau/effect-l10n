// `/de/ueber-uns` renders the canonical `/about` route.
import type { Reroute } from "@sveltejs/kit/hooks";
import * as SvelteKit from "@thomasfosterau/effect-l10n-svelte/SvelteKit";
import * as runtime from "../generated/l10n/web/runtime.js";

export const reroute: Reroute = SvelteKit.reroute(runtime);
