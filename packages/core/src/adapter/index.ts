/**
 * `@thomasfosterau/effect-l10n/adapter`: what a web framework adapter
 * builds on. The generated runtime's types, a reactive locale over it, and
 * rich text as a tree. It imports nothing, `effect` included (ADR 0003),
 * since it runs in the browser.
 *
 * @since 0.1.0
 */

/**
 * @since 0.1.0
 */
export * as LocaleStore from "./LocaleStore";

/**
 * @since 0.1.0
 */
export * as Rich from "./Rich";

/**
 * @since 0.1.0
 */
export type * as Runtime from "./Runtime";

/**
 * @since 0.3.0
 */
export * as Testing from "./Testing";
