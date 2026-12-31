// The split layout's message: each locale's implementation is a module that
// `loadLocale` imports, and formatting in a locale not yet loaded throws.
import { registerLoader } from "./loading";
import type { Message } from "./message";
import { type Impl, messageOf, own, resolve } from "./internal";

/** A message whose locales are modules of their own, loaded by 'loadLocale'. */
export const $split = <P, M extends string>(
  loaders: Readonly<Record<string, () => Promise<{ readonly default: Impl }>>>,
  formats?: Readonly<Record<string, string>>,
): Message<P, M> => {
  const impls: Record<string, Impl> = {};
  const pending: Record<string, Promise<void>> = {};
  registerLoader((requested) => {
    const locale = resolve(loaders, requested);
    if (own(impls, locale)) return undefined;
    if (!own(pending, locale))
      pending[locale] = loaders[locale]!().then(
        (module) => {
          impls[locale] = module.default;
        },
        (error) => {
          delete pending[locale];
          throw error;
        },
      );
    return pending[locale];
  });
  return messageOf(
    loaders,
    (line) => {
      if (!own(impls, line))
        throw new Error(
          "effect-l10n: locale " +
            JSON.stringify(line) +
            " is not loaded; await loadLocale(" +
            JSON.stringify(line) +
            ") first",
        );
      return impls[line]!;
    },
    formats,
  );
};
