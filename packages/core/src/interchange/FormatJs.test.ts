import { assert, describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Serializer from "../messageformat/Serializer";
import * as FormatJs from "./FormatJs";

const read = (text: string, options?: Parameters<typeof FormatJs.read>[1]) =>
  Effect.map(FormatJs.read(text, options), ({ entries, failures }) => ({
    entries: Array.map(entries, ({ message, ...entry }) => ({
      ...entry,
      text: Serializer.serialize(message),
    })),
    failures: Array.map(failures, ({ key, reason }) => [key, reason._tag]),
  }));

describe("FormatJs.read", () => {
  it.effect("reads texts, descriptors and namespaces", () =>
    Effect.gen(function* () {
      const { entries, failures } = yield* read(`{
        "$schema": "x",
        "hello": "Hello, <b>{name}</b>",
        "app.title": { "defaultMessage": "{0}", "description": "The title" },
        "nav": { "home": "Home" },
        "9f+b": { "defaultMessage": "Hash", "description": { "note": "An object" } }
      }`);
      assert.deepStrictEqual(failures, []);
      assert.deepStrictEqual(entries, [
        { key: "hello", id: "hello", text: "Hello, {#b}{$name}{/b}", warnings: [] },
        {
          key: "app.title",
          id: "app.title",
          text: "{$_0}",
          description: "The title",
          warnings: ["`0` is now `_0`"],
        },
        { key: "nav.home", id: "nav.home", text: "Home", warnings: [] },
        { key: "9f+b", id: "m_9f_b", text: "Hash", warnings: [] },
      ]);
    }),
  );

  it.effect("takes the converter's options", () =>
    Effect.gen(function* () {
      const { entries } = yield* read('{ "a": "<b>x</b>" }', { tags: false });
      assert.deepStrictEqual(
        Array.map(entries, ({ text }) => text),
        ["<b>x</b>"],
      );
    }),
  );

  it.effect("reports the messages it can't convert, and reads the rest", () =>
    Effect.gen(function* () {
      const { entries, failures } = yield* read(
        '{ "bad": "{n", "ast": [{ "type": 0 }], "none": "{n, spellout}", "good": "x" }',
      );
      assert.strictEqual(entries.length, 1);
      assert.deepStrictEqual(failures, [
        ["bad", "InvalidSyntax"],
        ["ast", "InvalidSyntax"],
        ["none", "UnsupportedFeature"],
      ]);
    }),
  );
});
