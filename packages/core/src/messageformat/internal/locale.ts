import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import type { Direction } from "../MessageValue";

const rtlScripts = ["Adlm", "Arab", "Hebr", "Mand", "Mend", "Nkoo", "Rohg", "Samr", "Syrc", "Thaa"];

const directions = /* @__PURE__ */ new Map<string, Direction>();
const maxCachedDirections = 256;

const computeDirection = (locale: string): Direction =>
  Result.match(
    Result.try(() => new Intl.Locale(locale).maximize().script),
    {
      onFailure: () => "auto",
      onSuccess: (script) =>
        script === undefined ? "auto" : Arr.contains(rtlScripts, script) ? "rtl" : "ltr",
    },
  );

/** A locale's direction, from its likely script; `auto` if it doesn't parse. */
export const localeDirection = (locale: string): Direction => {
  const cached = directions.get(locale);
  if (cached !== undefined) return cached;
  const direction = computeDirection(locale);
  if (directions.size >= maxCachedDirections) {
    const oldest = directions.keys().next();
    if (!oldest.done) directions.delete(oldest.value);
  }
  directions.set(locale, direction);
  return direction;
};
