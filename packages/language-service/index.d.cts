import type { init as plugin } from "./dist/Plugin.js";

declare const init: typeof plugin;
export = init;
