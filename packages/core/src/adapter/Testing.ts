/**
 * Helpers for testing code that uses messages, over the generated runtime.
 * They work in any test runner, and nothing they do is written to a cookie,
 * storage or the URL.
 *
 * @since 0.3.0
 */
import type { Runtime } from "./Runtime";

/**
 * What a test replaces in the generated runtime, and can put back.
 *
 * @since 0.3.0
 * @category models
 */
export interface TestRuntime<L extends string> extends Runtime<L> {
  readonly overwriteGetLocale: (fn: () => L) => () => void;
  readonly overwriteSetLocale: (fn: (locale: L) => void) => () => void;
}

/**
 * Makes `locale` the runtime's locale until the function it returns is
 * called, for a test runner's hooks. `setLocale` still changes it, without a
 * reload.
 *
 * @example
 * ```ts
 * let restore: () => void;
 * beforeEach(() => { restore = Testing.overwriteLocale(runtime, "de"); });
 * afterEach(() => restore());
 * ```
 *
 * @since 0.3.0
 * @category overrides
 */
export const overwriteLocale = <L extends string>(
  runtime: TestRuntime<L>,
  locale: NoInfer<L>,
): (() => void) => {
  let current: L = locale;
  const restoreGet = runtime.overwriteGetLocale(() => current);
  const restoreSet = runtime.overwriteSetLocale((next) => {
    current = next;
  });
  return () => {
    restoreSet();
    restoreGet();
  };
};

/**
 * Runs `transform`, which may be asynchronous, with `locale` as the runtime's locale,
 * then restores the one before. The locale is the module's, so don't run two
 * at once.
 *
 * @example
 * ```ts
 * const title = await Testing.withLocale(runtime, "de", () => m.title({ name: "Ana" }));
 * ```
 *
 * @since 0.3.0
 * @category overrides
 */
export const withLocale = <L extends string, A>(
  runtime: TestRuntime<L>,
  locale: NoInfer<L>,
  transform: () => A | Promise<A>,
): Promise<A> => {
  const restore = overwriteLocale(runtime, locale);
  return new Promise<A>((resolve) => {
    resolve(transform());
  }).finally(restore);
};

/**
 * Text without the Unicode isolates a message puts around its placeholders,
 * to compare with a plain string.
 *
 * @example
 * ```ts
 * expect(Testing.withoutIsolates(heading.textContent)).toBe("Welcome, Ana");
 * ```
 *
 * @since 0.3.0
 * @category text
 */
export const withoutIsolates = (text: string): string => text.replace(/[\u2066-\u2069]/g, "");
