import * as Array from "effect/Array";
import * as Option from "effect/Option";
import { describe, expect, it } from "vite-plus/test";
import { completions } from "./completions";

/** The names offered at the `^` in a text, and the text they would replace. */
const complete = (marked: string, params: ReadonlyArray<string> = []) => {
  const offset = marked.indexOf("^");
  const text = marked.replace("^", "");
  return Option.getOrUndefined(
    Option.map(
      completions(text, offset, { params, functions: {}, custom: ["gender", "app:rank"] }),
      ({ start, entries }) => ({
        replaces: text.slice(start, offset),
        names: Array.map(entries, ({ name }) => name),
      }),
    ),
  );
};

describe("completions", () => {
  it("offers the message's variables and its declared parameters, not the word being typed", () => {
    expect(complete("{$first} {$la^ {$second}", ["count"])).toEqual({
      replaces: "$la",
      names: ["$count", "$first", "$second"],
    });
  });

  it("offers variables in a declaration, a selector and an option", () => {
    expect(complete(".input {$a :number}\n.match $^")?.names).toEqual(["$a"]);
    expect(complete("{$a :number minimumFractionDigits=$^}")?.names).toEqual(["$a"]);
  });

  it("offers functions where one can be called", () => {
    expect(complete("{$a :app:r^")).toEqual({
      replaces: ":app:r",
      names: [":gender", ":app:rank"],
    });
    expect(complete("{:^}")?.names).toEqual([":gender", ":app:rank"]);
  });

  it("offers nothing in text", () => {
    expect(complete("Costs $^", ["count"])).toBeUndefined();
    expect(complete("Total:^")).toBeUndefined();
    expect(complete("{$a} :^")).toBeUndefined();
  });
});
