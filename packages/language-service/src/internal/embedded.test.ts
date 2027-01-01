import { assert, describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { messageAt, offsetOf, positionOf } from "./embedded";
import { Parser } from "./parser";

const find = (source: string) => Parser.use((parser) => parser.messages("/app.ts", source));

const texts = (source: string) =>
  Effect.map(
    find(source),
    Array.map(({ text }) => text),
  );

describe("embedded", () => {
  it.layer(Parser.layer)((scoped) => {
    scoped.effect.each([
      {
        through: "the package",
        source: `import { Message } from "@thomasfosterau/effect-l10n"; Message.make("a")`,
      },
      {
        through: "an alias",
        source: `import { Message as M } from "@thomasfosterau/effect-l10n"; M.make("a")`,
      },
      {
        through: "a namespace",
        source: `import * as L from "@thomasfosterau/effect-l10n"; L.Message.make("a")`,
      },
      {
        through: "the module",
        source: `import * as M from "@thomasfosterau/effect-l10n/Message"; M.make("a")`,
      },
      {
        through: "the function",
        source: `import { make as m } from "@thomasfosterau/effect-l10n/Message"; m("a")`,
      },
      {
        through: "a template",
        source: 'import * as M from "@thomasfosterau/effect-l10n/Message"; M.make(`a`)',
      },
    ])("finds a message made through $through", ({ source }) =>
      Effect.gen(function* () {
        assert.deepStrictEqual(yield* texts(source), ["a"]);
      }),
    );

    scoped.effect("ignores another library's Message, and text built at run time", () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(
          yield* texts(`import { Message } from "other"; Message.make("a")`),
          [],
        );
        assert.deepStrictEqual(
          yield* texts(
            `import { Message } from "@thomasfosterau/effect-l10n"; Message.make("a" + b)`,
          ),
          [],
        );
      }),
    );

    scoped.effect("finds each string in a translation, with its locale", () =>
      Effect.gen(function* () {
        const found = yield* find(
          `import { Translation } from "@thomasfosterau/effect-l10n";
           export default Translation.partial(catalog, "de", { a: "eins", "b.c": "zwei", d: () => x });`,
        );
        assert.deepStrictEqual(
          Array.map(found, ({ text, locale }) => [text, Option.getOrNull(locale)]),
          [
            ["eins", "de"],
            ["zwei", "de"],
          ],
        );
      }),
    );

    scoped.effect("reads the parameters a message declares", () =>
      Effect.gen(function* () {
        const [message] = yield* find(
          `import { Message } from "@thomasfosterau/effect-l10n";
           Message.make("a", { id: "x", params: { count: Schema.Number, "user-name": Schema.String } })`,
        );
        assert.deepStrictEqual(message?.params, ["count", "user-name"]);
      }),
    );

    scoped.effect("maps between the text and the file across an escape", () =>
      Effect.gen(function* () {
        const source = String.raw`import { Message } from "@thomasfosterau/effect-l10n"; Message.make("a\n{$b}")`;
        const position = source.indexOf("{$b}");
        const mapped = Option.map(messageAt(yield* find(source), position), (message) => ({
          offset: offsetOf(message, position),
          position: positionOf(message, 2),
          fromEnd: positionOf(message, message.text.length) - message.end,
        }));
        assert.deepStrictEqual(Option.getOrUndefined(mapped), { offset: 2, position, fromEnd: 0 });
      }),
    );
  });
});
