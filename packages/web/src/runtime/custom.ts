import type { Locale } from "./generated";
import { invalidateLocale } from "./locale";

const clientStrategies = /* @__PURE__ */ new Map<
  string,
  { readonly getLocale: () => string | undefined; readonly setLocale?: (locale: Locale) => void }
>();
const serverStrategies = /* @__PURE__ */ new Map<
  string,
  { readonly getLocale: (request: Request) => string | undefined }
>();

/** @internal */
export const readCustom = (name: string): string | undefined =>
  clientStrategies.get(name)?.getLocale();
/** @internal */
export const requestCustom = (name: string, request: Request): string | undefined =>
  serverStrategies.get(name)?.getLocale(request);
/** @internal */
export const writeCustom = (name: string, locale: Locale): void =>
  clientStrategies.get(name)?.setLocale?.(locale);

/** Defines a `custom-<name>` strategy for the client: `getLocale()`, and `setLocale(locale)` if it persists. */
export const defineCustomClientStrategy = (
  name: string,
  handler: {
    readonly getLocale: () => string | undefined;
    readonly setLocale?: (locale: Locale) => void;
  },
): void => {
  clientStrategies.set(name, handler);
  invalidateLocale();
};

/** Defines a `custom-<name>` strategy for the server: `getLocale(request)`. */
export const defineCustomServerStrategy = (
  name: string,
  handler: { readonly getLocale: (request: Request) => string | undefined },
): void => {
  serverStrategies.set(name, handler);
};
