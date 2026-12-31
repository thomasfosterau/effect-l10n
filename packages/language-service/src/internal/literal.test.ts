import { describe, expect, it } from "vite-plus/test";
import { offsetsOf } from "./literal";

describe("offsetsOf", () => {
  it("gives each character its own offset, then the end's", () => {
    expect(offsetsOf("abc")).toEqual([0, 1, 2, 3]);
  });

  it("counts an escape as what it stands for", () => {
    expect(offsetsOf(String.raw`a\n\x41\u0041b`)).toEqual([0, 1, 3, 7, 13, 14]);
  });

  it("gives both halves of a surrogate pair written as one escape its offset", () => {
    expect(offsetsOf(String.raw`\u{1F600}!`)).toEqual([0, 0, 9, 10]);
    expect(offsetsOf(String.raw`\u{41}!`)).toEqual([0, 6, 7]);
  });

  it("skips a line continuation, and counts a CRLF as one line break", () => {
    expect(offsetsOf("a\\\nb")).toEqual([0, 3, 4]);
    expect(offsetsOf("a\\\r\nb")).toEqual([0, 4, 5]);
    expect(offsetsOf("a\r\nb")).toEqual([0, 1, 3, 4]);
  });
});
