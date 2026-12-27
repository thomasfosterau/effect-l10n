import type { Locale } from "./generated";
import { isLocale } from "./locale";

type Loader = (locale: Locale) => Promise<void> | undefined;
const loaders = /* @__PURE__ */ new Set<Loader>();

/** Registers a split message's loader; the message modules call it. */
export const registerLoader = (load: Loader): void => {
  loaders.add(load);
};

/** Loads the imported messages in `locale`; await it before formatting in that locale. */
export const loadLocale = async (locale: Locale): Promise<void> => {
  if (isLocale(locale)) await Promise.all(Array.from(loaders, async (load) => load(locale)));
};
