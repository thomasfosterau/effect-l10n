import { describe, expect, it } from "vite-plus/test";
import { render, tree } from "./Rich";
import type { Part } from "./Runtime";

const thunk = (value: string): Part<"b" | "i" | "br"> => ({ type: "text", value });
const callback = (
  kind: "open" | "close" | "standalone",
  name: "b" | "i" | "br",
): Part<"b" | "i" | "br"> => ({
  type: "markup",
  kind,
  name,
  options: {},
});

const placeholder = (type: string, value: string): Part<"b"> => ({
  type,
  value,
  parts: [],
  locale: "en",
});

describe("tree", () => {
  it("shows a placeholder of any type as its text, and a fallback in braces", () => {
    const parts: Array<Part<"b">> = [
      placeholder("x:shout", "HI "),
      placeholder("l10n:list", "Ana and Ben "),
      { type: "fallback", source: "$name" },
    ];
    expect(tree(parts)).toEqual([{ type: "text", value: "HI Ana and Ben {$name}" }]);
  });

  it("nests markup and merges adjacent text", () => {
    const parts: Array<Part<"b" | "i" | "br">> = [
      thunk("a "),
      { type: "bidiIsolation", value: "⁨" },
      { type: "number", value: "3", parts: [], locale: "en" },
      { type: "bidiIsolation", value: "⁩" },
      callback("open", "b"),
      thunk("bold "),
      callback("open", "i"),
      thunk("both"),
      callback("close", "i"),
      callback("close", "b"),
      callback("standalone", "br"),
      { type: "fallback", source: "$name" },
    ];
    expect(tree(parts)).toEqual([
      { type: "text", value: "a ⁨3⁩" },
      {
        type: "markup",
        name: "b",
        options: {},
        children: [
          { type: "text", value: "bold " },
          { type: "markup", name: "i", options: {}, children: [{ type: "text", value: "both" }] },
        ],
      },
      { type: "markup", name: "br", options: {}, children: [] },
      { type: "text", value: "{$name}" },
    ]);
  });

  it("closes the elements opened inside the one a close part ends", () => {
    expect(
      tree([
        callback("open", "b"),
        callback("open", "i"),
        thunk("x"),
        callback("close", "b"),
        thunk("y"),
      ]),
    ).toEqual([
      {
        type: "markup",
        name: "b",
        options: {},
        children: [
          { type: "markup", name: "i", options: {}, children: [{ type: "text", value: "x" }] },
        ],
      },
      { type: "text", value: "y" },
    ]);
  });

  it("drops an unmatched close and ends what is left open", () => {
    expect(tree([callback("close", "i"), callback("open", "b"), thunk("x")])).toEqual([
      { type: "markup", name: "b", options: {}, children: [{ type: "text", value: "x" }] },
    ]);
  });

  it("keeps a markup part's options", () => {
    const parts: Array<Part<"a">> = [
      { type: "markup", kind: "open", name: "a", options: { href: "/x" } },
      { type: "markup", kind: "close", name: "a", options: {} },
    ];
    expect(tree(parts)).toEqual([
      { type: "markup", name: "a", options: { href: "/x" }, children: [] },
    ]);
  });
});

describe("render", () => {
  it("renders depth first", () => {
    const out = render(
      tree([thunk("a"), callback("open", "b"), thunk("c"), callback("close", "b")]),
      {
        text: (value) => value,
        markup: (node, children) => `[${node.name}:${children.join("")}]`,
      },
    );
    expect(out).toEqual(["a", "[b:c]"]);
  });
});
