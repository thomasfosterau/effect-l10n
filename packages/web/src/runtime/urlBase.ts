/** @internal */
export const base = (): string =>
  typeof location === "undefined" ? "http://localhost/" : location.href;
