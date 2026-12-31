import * as Array from "effect/Array";
import * as Option from "effect/Option";
import typescript from "typescript";
import { describe, expect, it } from "vite-plus/test";
import { embedded, messageAt, offsetOf, positionOf } from "./embedded";

const find = (source: string) =>
  embedded(
    typescript,
    typescript.createSourceFile("app.ts", source, typescript.ScriptTarget.ES2022),
  );

const texts = (source: string) => Array.map(find(source), ({ text }) => text);

describe("embedded", () => {
  it.each([
    ["the package", `import { Message } from "@thomasfosterau/effect-l10n"; Message.make("a")`],
    ["an alias", `import { Message as M } from "@thomasfosterau/effect-l10n"; M.make("a")`],
    ["a namespace", `import * as L from "@thomasfosterau/effect-l10n"; L.Message.make("a")`],
    ["the module", `import * as M from "@thomasfosterau/effect-l10n/Message"; M.make("a")`],
    ["the function", `import { make as m } from "@thomasfosterau/effect-l10n/Message"; m("a")`],
    ["a template", 'import * as M from "@thomasfosterau/effect-l10n/Message"; M.make(`a`)'],
  ])("finds a message made through %s", (_, source) => {
    expect(texts(source)).toEqual(["a"]);
  });

  it("ignores another library's Message, and text built at run time", () => {
    expect(texts(`import { Message } from "other"; Message.make("a")`)).toEqual([]);
    expect(
      texts(`import { Message } from "@thomasfosterau/effect-l10n"; Message.make("a" + b)`),
    ).toEqual([]);
  });

  it("finds each string in a translation, with its locale", () => {
    const found = find(
      `import { Translation } from "@thomasfosterau/effect-l10n";
       export default Translation.partial(catalog, "de", { a: "eins", "b.c": "zwei", d: () => x });`,
    );
    expect(Array.map(found, ({ text, locale }) => [text, Option.getOrNull(locale)])).toEqual([
      ["eins", "de"],
      ["zwei", "de"],
    ]);
  });

  it("reads the parameters a message declares", () => {
    const [message] = find(
      `import { Message } from "@thomasfosterau/effect-l10n";
       Message.make("a", { id: "x", params: { count: Schema.Number, "user-name": Schema.String } })`,
    );
    expect(message?.params).toEqual(["count", "user-name"]);
  });

  it("maps between the text and the file across an escape", () => {
    const source = String.raw`import { Message } from "@thomasfosterau/effect-l10n"; Message.make("a\n{$b}")`;
    const position = source.indexOf("{$b}");
    const mapped = Option.map(messageAt(find(source), position), (message) => ({
      offset: offsetOf(message, position),
      position: positionOf(message, 2),
      fromEnd: positionOf(message, message.text.length) - message.end,
    }));
    expect(Option.getOrUndefined(mapped)).toEqual({ offset: 2, position, fromEnd: 0 });
  });
});
