// The per-locale layout's message: one locale's implementation, for a build
// that ships only that locale. Asking it for another locale throws.
import type { Message, MessageOptions } from "./generated";
import { type Impl, type Params, run } from "./internal";

/** A message in one locale, with its direction resolved when it was emitted. */
export const $fixed = <P, M extends string>(
  l: string,
  d: "ltr" | "rtl",
  impl: Impl,
): Message<P, M> => {
  const at = (s: boolean, params: Params | undefined, options: MessageOptions | undefined) => {
    if (options !== undefined && options.locale !== undefined && options.locale !== l)
      throw new Error(
        "effect-l10n: this build has only the locale " +
          JSON.stringify(l) +
          ", not " +
          JSON.stringify(options.locale),
      );
    return run(impl, l, d, s, params, options);
  };
  const format = (params?: Params, options?: MessageOptions) => at(true, params, options);
  format.parts = (params?: Params, options?: MessageOptions) => at(false, params, options);
  return format as Message<P, M>;
};
