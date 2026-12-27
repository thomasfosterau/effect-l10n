import type { Locale } from "./generated";
import { negotiate } from "./negotiate";

const acceptLanguage = (header: string | null): ReadonlyArray<string> =>
  (header || "")
    .split(",")
    .map((item, i) => {
      const [tag = "", ...params] = item.trim().split(";");
      const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
      return { tag: tag.trim(), q: q === undefined ? 1 : Number(q.slice(2)), i };
    })
    .filter((item) => item.tag !== "" && item.tag !== "*" && item.q > 0)
    .sort((a, b) => b.q - a.q || a.i - b.i)
    .map((item) => item.tag);

/** @internal */
export const requestLanguages = (request: Request): Locale | undefined =>
  negotiate(acceptLanguage(request.headers.get("accept-language")));
