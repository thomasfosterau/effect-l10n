// The adapter, bound to this project's generated runtime.
import { SvelteL10n } from "@thomasfosterau/effect-l10n-svelte";
import * as runtime from "../generated/l10n/web/runtime.js";

export const { provide, useLocale } = SvelteL10n.make(runtime);
