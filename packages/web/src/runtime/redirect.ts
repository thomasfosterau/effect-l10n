import type { Locale } from "./generated";
import { localizeUrl } from "./urlPrefix";

/** @internal */
export const redirectTo = (request: Request, locale: Locale): Response | undefined => {
  if (request.method !== "GET") return undefined;
  const localized = localizeUrl(request.url, { locale });
  return localized.href === new URL(request.url).href
    ? undefined
    : Response.redirect(localized.href, 307);
};
