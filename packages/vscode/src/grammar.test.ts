// Highlights code with the extension's grammar added to TypeScript's, on the
// engine VS Code uses.
import * as Array from "effect/Array";
import * as String from "effect/String";
import { createHighlighter } from "shiki";
import { describe, expect, it } from "vite-plus/test";
import grammar from "../syntaxes/injection.tmLanguage.json" with { type: "json" };

const highlighter = await createHighlighter({
  themes: ["dark-plus"],
  langs: ["typescript", { ...grammar, name: "effect-l10n", injectTo: ["source.ts"] }],
});

/** Each token of some kind in the code, with the last part of its scope. */
const scoped = (code: string, kind: RegExp) =>
  Array.flatMap(
    highlighter
      .codeToTokens(code, { lang: "typescript", theme: "dark-plus", includeExplanation: true })
      .tokens.flat(),
    ({ explanation = [] }) =>
      Array.flatMap(explanation, ({ content, scopes }) =>
        Array.map(
          Array.filter(scopes.slice(-1), ({ scopeName }) => kind.test(scopeName)),
          ({ scopeName }) => [content, String.split(".")(scopeName)[0]],
        ),
      ),
  );

const messageFormat = /^(?!punctuation|meta).*\.messageformat$/;

describe("the grammar", () => {
  it("highlights a message, and the code after it as before", () => {
    const code = globalThis.String.raw`Message.make(
  // Shown in the cart
  ".input {$count :integer}\n.match $count\n* {{{$count} {#b}new{/b}}}",
  { id: "a", text: "{$no}" },
);
const after = "{$no}";`;
    expect(scoped(code, messageFormat)).toEqual([
      [".input", "keyword"],
      ["$count", "variable"],
      [":integer", "entity"],
      [globalThis.String.raw`\n`, "constant"],
      [".match", "keyword"],
      ["$count", "variable"],
      [globalThis.String.raw`\n`, "constant"],
      ["*", "keyword"],
      ["$count", "variable"],
      ["#b", "entity"],
      ["/b", "entity"],
    ]);
    expect(scoped(code, /^(comment|meta\.object-literal\.key|storage)/)).toEqual([
      [" Shown in the cart", "comment"],
      ["id", "meta"],
      ["text", "meta"],
      ["const", "storage"],
    ]);
  });

  it("highlights a translation's strings, but not its keys or other arguments", () => {
    const code = `Translation.partial(catalog, "{$locale}", {
  "{$key}": "{$a}",
  b:
    '{$b}',
  c: ({ vars }) => other("{$c}"),
});`;
    expect(scoped(code, messageFormat)).toEqual([
      ["$a", "variable"],
      ["$b", "variable"],
    ]);
  });

  it("stops at the end of a message that is still being written", () => {
    const code = `Message.make("{$a", { id: "a" });\nMessage.make('{$b');\nMessage.make("{{{$c |d");\nconst after = 1;`;
    expect(scoped(code, /^storage/)).toEqual([["const", "storage"]]);
    expect(scoped(code, /^meta\.object-literal\.key/)).toEqual([["id", "meta"]]);
  });
});
