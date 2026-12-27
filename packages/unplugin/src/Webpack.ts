/**
 * The webpack plugin: compiles the project's messages when a build starts, and
 * again in watch mode as its catalogs, translations and config are edited.
 * The app imports the output from disk or as virtual modules.
 *
 * @since 0.3.0
 */
import type { WebpackPluginInstance } from "webpack";
import { createWebpackPlugin } from "unplugin";
import type { Options } from "./internal/project";
import { name } from "./internal/project";
import * as Webpack from "./internal/webpack";

export type { Options } from "./internal/project";

const plugin = createWebpackPlugin((options: Options) => {
  const { attach, hooks } = Webpack.pluginFor(options);
  return { name, ...hooks, webpack: attach };
});

/**
 * The plugin for the project `options` describe.
 *
 * ```js
 * // webpack.config.js
 * import { effectL10n } from "@thomasfosterau/effect-l10n-unplugin/Webpack";
 *
 * export default { plugins: [effectL10n({ output: "virtual" })] };
 * ```
 *
 * Errors in the messages are errors of the compilation, so a build fails,
 * and the dev server shows them and keeps the last output.
 *
 * @category constructors
 * @since 0.3.0
 */
export const effectL10n = (options: Options = {}): WebpackPluginInstance => plugin(options);
