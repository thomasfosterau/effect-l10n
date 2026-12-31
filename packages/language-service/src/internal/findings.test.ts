import * as Array from "effect/Array";
import { describe, expect, it } from "vite-plus/test";
import { findings } from "./findings";

const find = (text: string, locale = "en") =>
  Array.map(
    findings(text, { locale, functions: {}, custom: ["number"] }),
    ({ code, severity, start, end }) => [severity, code, text.slice(start, end)],
  );

describe("findings", () => {
  it("marks a function that doesn't exist, wherever it is called", () => {
    expect(find(".local $x = {$a :nubmer}\n{{{$x} {$b :number}}}")).toEqual([
      ["warning", "unknown-function", ":nubmer"],
    ]);
  });

  it("checks variants against the locale's plural rules", () => {
    const text = ".input {$n :number}\n.match $n\nfew {{f}}\n* {{o}}";
    expect(find(text)).toEqual([["warning", "unreachable-variant", "few"]]);
    expect(find(text, "pl")).toEqual([]);
  });

  it("marks a syntax error alone", () => {
    expect(find("{$a :nubmer} {$")).toEqual([["error", "syntax-error", ""]]);
  });
});
