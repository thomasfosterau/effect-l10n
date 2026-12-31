// The per-locale layout's message: one locale's implementation, for a build
// that ships only that locale. Asking it for another locale throws. Its
// text formats in 'l', which is the served locale unless the text is from
// another language or script, when 'requested' names the served one.
import type { Message, MessageOptions } from "./message";
import { type Impl, type Params, run } from "./internal";

/** A message in one locale, with its direction resolved when it was emitted. */
export const $fixed = <P, M extends string>(
  line: string,
  digits: "ltr" | "rtl",
  impl: Impl,
  requested: string = line,
): Message<P, M> => {
  const at = (flag: boolean, params: Params | undefined, options: MessageOptions | undefined) => {
    if (options !== undefined && options.locale !== undefined && options.locale !== requested)
      throw new Error(
        "effect-l10n: this build has only the locale " +
          JSON.stringify(requested) +
          ", not " +
          JSON.stringify(options.locale),
      );
    return run(impl, line, digits, flag, params, options);
  };
  const format = (params?: Params, options?: MessageOptions) => at(true, params, options);
  format.parts = (params?: Params, options?: MessageOptions) => at(false, params, options);
  return format as Message<P, M>;
};
