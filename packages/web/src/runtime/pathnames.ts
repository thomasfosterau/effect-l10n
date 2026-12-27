import { type Locale, pathnames } from "./generated";

/** @internal */
export const localizePath = (path: string, locale: Locale): string =>
  Object.prototype.hasOwnProperty.call(pathnames, path) ? (pathnames[path]![locale] ?? path) : path;
/** @internal */
export const canonicalPath = (path: string, locale: Locale): string => {
  for (const canonical of Object.keys(pathnames))
    if (pathnames[canonical]![locale] === path) return canonical;
  return path;
};
