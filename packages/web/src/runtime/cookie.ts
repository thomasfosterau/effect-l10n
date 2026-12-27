import { cookieAttributes, cookieName, type Locale } from "./generated";

const cookieFrom = (header: string | null): string | undefined => {
  if (!header) return undefined;
  for (const pair of header.split(";")) {
    const at = pair.indexOf("=");
    if (at > 0 && pair.slice(0, at).trim() === cookieName) {
      try {
        return decodeURIComponent(pair.slice(at + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
};

/** @internal */
export const readCookie = (): string | undefined =>
  typeof document === "undefined" ? undefined : cookieFrom(document.cookie);
/** @internal */
export const requestCookie = (request: Request): string | undefined =>
  cookieFrom(request.headers.get("cookie"));
/** @internal */
export const writeCookie = (locale: Locale): void => {
  if (typeof document !== "undefined")
    document.cookie = `${cookieName}=` + encodeURIComponent(locale) + cookieAttributes;
};
