import { assert, describe, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Eq from "effect/Equal";
import * as P from "effect/Predicate";
import * as Result from "effect/Result";
import * as DataModel from "../messageformat/DataModel";
import { parseResult } from "../messageformat/Parser";
import { serialize } from "../messageformat/Serializer";
import { type PseudoLocale, PseudoLocale as PseudoLocales, pseudoMessage } from "./pseudo";

const pseudo = (source: string, locale: PseudoLocale) =>
  Result.match(parseResult(source), {
    onFailure: (error) => error.message,
    onSuccess: (message) => serialize(pseudoMessage(message, locale)),
  });

const canonical = (source: string) =>
  Result.match(parseResult(source), { onFailure: (error) => error.message, onSuccess: serialize });

const placeholders = (pattern: DataModel.Pattern) => Arr.filter(pattern, P.not(P.isString));

/** A message without its literal text: what must survive untouched. */
const skeleton = (message: DataModel.Message) => {
  return message.type === "message"
    ? { declarations: message.declarations, patterns: [placeholders(message.pattern)] }
    : {
        declarations: message.declarations,
        selectors: message.selectors,
        keys: Arr.map(message.variants, ({ keys }) => keys),
        patterns: Arr.map(message.variants, ({ value }) => placeholders(value)),
      };
};

describe("pseudoMessage", () => {
  it.prop("changes only literal text", [DataModel.Message, PseudoLocales], ([message, locale]) => {
    const changed = pseudoMessage(message, locale);
    assert.isTrue(Eq.equals(skeleton(changed), skeleton(message)));
  });

  it("accents, lengthens and brackets en-XA", () => {
    assert.strictEqual(pseudo("Hello, {$name}!", "en-XA"), "[Ĥééļļöö, {$name}!]");
    assert.strictEqual(
      pseudo(".input {$n :integer} .match $n one {{One item}} * {{}}", "en-XA"),
      canonical(".input {$n :integer} .match $n one {{[ÖÖñéé îţééɱ]}} * {{}}"),
    );
    const text = "The quick brown fox jumps over the lazy dog and settles down for the afternoon.";
    const ratio = Arr.fromIterable(pseudo(text, "en-XA")).length / text.length;
    assert.isTrue(ratio > 1.2 && ratio < 1.4, `${ratio}`);
  });

  it("overrides each word's direction in ar-XB", () => {
    assert.strictEqual(
      pseudo("Don't stop, {$name}!", "ar-XB"),
      "\u200F\u202EDon't\u202C\u200F \u200F\u202Estop\u202C\u200F, {$name}!",
    );
  });
});
