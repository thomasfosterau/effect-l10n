// Renders each request in its locale (from the URL, the cookie or
// Accept-Language), redirecting to the URL in that locale.
import type { Handle } from "@sveltejs/kit/hooks";
import * as SvelteKit from "@thomasfosterau/effect-l10n-svelte/SvelteKit";
import * as server from "../generated/l10n/web/server.js";

export const handle: Handle = SvelteKit.handle(server);
