import type { Locale } from "./generated";
import { negotiate } from "./negotiate";

const acceptLanguage = (header: string | null): ReadonlyArray<string> =>
  (header || "")
    .split(",")
    .map((item, index) => {
      const [tag = "", ...params] = item.trim().split(";");
      const findText = params.map((param) => param.trim()).find((path) => path.startsWith("q="));
      return {
        tag: tag.trim(),
        q: findText === undefined ? 1 : Number(findText.slice(2)),
        i: index,
      };
    })
    .filter((item) => item.tag !== "" && item.tag !== "*" && item.q > 0)
    .sort((left, right) => right.q - left.q || left.i - right.i)
    .map((item) => item.tag);

/** @internal */
export const requestLanguages = (request: Request): Locale | undefined =>
  negotiate(acceptLanguage(request.headers.get("accept-language")));
