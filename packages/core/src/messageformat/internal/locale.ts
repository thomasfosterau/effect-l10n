import * as Array from "effect/Array";
import * as Iterable from "effect/Iterable";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type { Direction } from "../MessageValue";

const rtlScripts = ["Adlm", "Arab", "Hebr", "Mand", "Mend", "Nkoo", "Rohg", "Samr", "Syrc", "Thaa"];

const directions = /* @__PURE__ */ MutableHashMap.empty<string, Direction>();
const maxCachedDirections = 256;

const computeDirection = (locale: string): Direction =>
  Result.match(
    Result.try(() => new Intl.Locale(locale).maximize().script),
    {
      onFailure: () => "auto",
      onSuccess: (script) =>
        script === undefined ? "auto" : Array.contains(rtlScripts, script) ? "rtl" : "ltr",
    },
  );

/** A locale's direction, from its likely script; `auto` if it doesn't parse. */
export const localeDirection = (locale: string): Direction =>
  Option.getOrElse(MutableHashMap.get(directions, locale), () => {
    const direction = computeDirection(locale);
    if (MutableHashMap.size(directions) >= maxCachedDirections) {
      MutableHashMap.remove(directions, Iterable.headUnsafe(MutableHashMap.keys(directions)));
    }
    MutableHashMap.set(directions, locale, direction);
    return direction;
  });
