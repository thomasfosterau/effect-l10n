import { describe, expect, it } from "vite-plus/test";
import { linesOf, offsetAt, placeOf } from "./lines";

describe("lines", () => {
  const lines = linesOf("a\r\n😀b\r\rc\n");

  it.each([
    ["the start", 0, { line: 0, character: 0 }],
    ["after a surrogate pair", 5, { line: 1, character: 2 }],
    ["an empty line", 7, { line: 2, character: 0 }],
    ["after a carriage return", 8, { line: 3, character: 0 }],
    ["the end", 10, { line: 4, character: 0 }],
  ])("maps %s both ways", (_, offset, place) => {
    expect(placeOf(lines, offset)).toEqual(place);
    expect(offsetAt(lines, place)).toBe(offset);
  });

  it("takes a place past the end as the end", () => {
    expect(offsetAt(lines, { line: 9, character: 0 })).toBe(10);
    expect(offsetAt(lines, { line: 4, character: 9 })).toBe(10);
  });
});
