import { assert, describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  androidQualifier,
  appleIdentifier,
  fallbackChain,
  fromString,
  InvalidLocale,
  Locale,
  negotiate,
  parentOf,
} from "./Locale";

const locale = (tag: string) =>
  Result.match(fromString(tag), {
    onFailure: (error) => assert.fail(error.message),
    onSuccess: (value) => value,
  });

const locales = (...tags: Array.NonEmptyArray<string>) => Array.map(tags, locale);

describe("fromString", () => {
  it("canonicalises case, deprecated subtags and extensions", () => {
    assert.strictEqual(locale("EN-us"), "en-US");
    assert.strictEqual(locale("zh-hant-tw"), "zh-Hant-TW");
    assert.strictEqual(locale("iw"), "he");
    assert.strictEqual(locale("und"), "und");
    assert.strictEqual(locale("de-DE-u-co-phonebk"), "de-DE-u-co-phonebk");
  });

  it("fails with InvalidLocale for a malformed tag", () => {
    Array.forEach(["", "en_US", "a", "toolongsubtag-x"], (tag) => {
      const result = fromString(tag);
      assert.isTrue(Result.isFailure(result) && result.failure instanceof InvalidLocale, tag);
    });
  });

  it("decodes through the schema", () => {
    assert.strictEqual(Schema.decodeSync(Locale)("FR-ca"), "fr-CA");
    assert.isTrue(Option.isNone(Schema.decodeOption(Locale)("fr_CA")));
  });
});

describe("negotiate", () => {
  const available = locales("en", "en-GB", "de", "zh-Hans", "zh-Hant", "pt-BR");

  it("prefers an exact or truncated match", () => {
    assert.deepStrictEqual(negotiate(["en-GB"], available), Option.some(locale("en-GB")));
    assert.deepStrictEqual(negotiate(["de-CH-u-ca-gregory"], available), Option.some(locale("de")));
    assert.deepStrictEqual(negotiate(["fr", "de"], available), Option.some(locale("de")));
  });

  it("matches the same language and script with best fit only", () => {
    assert.deepStrictEqual(negotiate(["zh-TW"], available), Option.some(locale("zh-Hant")));
    assert.deepStrictEqual(negotiate(["zh-CN"], available), Option.some(locale("zh-Hans")));
    assert.deepStrictEqual(negotiate(["pt-PT"], available), Option.some(locale("pt-BR")));
    assert.isTrue(Option.isNone(negotiate(["pt-PT"], available, "lookup")));
    assert.isTrue(Option.isNone(negotiate(["zh-TW"], available, "lookup")));
  });

  it("skips malformed requests and finds nothing for unrelated ones", () => {
    assert.deepStrictEqual(negotiate(["en_US", "de"], available), Option.some(locale("de")));
    assert.isTrue(Option.isNone(negotiate(["ja", "und"], available)));
  });
});

describe("fallbackChain", () => {
  it("follows CLDR parents, then the source", () => {
    const source = locale("en");
    assert.deepStrictEqual(
      fallbackChain(locale("de-CH"), { source }),
      locales("de-CH", "de", "en"),
    );
    assert.deepStrictEqual(
      fallbackChain(locale("en-AU"), { source }),
      locales("en-AU", "en-001", "en"),
    );
    assert.deepStrictEqual(
      fallbackChain(locale("es-MX"), { source }),
      locales("es-MX", "es-419", "es", "en"),
    );
    assert.deepStrictEqual(
      fallbackChain(locale("zh-Hant-TW"), { source }),
      locales("zh-Hant-TW", "zh-Hant", "en"),
    );
    assert.deepStrictEqual(fallbackChain(locale("en")), locales("en"));
  });

  it("uses an explicit chain instead", () => {
    const fallbacks = { "fr-CA": locales("fr", "en") };
    assert.deepStrictEqual(
      fallbackChain(locale("fr-CA"), { fallbacks, source: locale("en") }),
      locales("fr-CA", "fr", "en"),
    );
  });

  it("follows a variant's parent and the parent's own chain", () => {
    const parents = { "en-AU": locale("en-GB"), "en-GB": locale("en-001") };
    assert.deepStrictEqual(
      fallbackChain(locale("en-AU"), { parents, source: locale("en") }),
      locales("en-AU", "en-GB", "en-001", "en"),
    );
    const fallbacks = { "en-001": locales("en-US") };
    assert.deepStrictEqual(
      fallbackChain(locale("en-GB"), { fallbacks, parents, source: locale("en") }),
      locales("en-GB", "en-001", "en-US", "en"),
    );
  });

  it("leaves a cycle of parents for CLDR's", () => {
    const parents = { "en-AU": locale("en-GB"), "en-GB": locale("en-AU") };
    assert.deepStrictEqual(
      fallbackChain(locale("en-AU"), { parents, source: locale("en") }),
      locales("en-AU", "en-GB", "en-001", "en"),
    );
  });

  it("gives a non-default script no parent", () => {
    assert.isTrue(Option.isNone(parentOf(locale("sr-Latn"))));
    assert.deepStrictEqual(parentOf(locale("sr-Cyrl-RS")), Option.some(locale("sr-Cyrl")));
    assert.isTrue(Option.isNone(parentOf(locale("und"))));
  });

  it("uses the likely script for region-only locales", () => {
    assert.deepStrictEqual(parentOf(locale("zh-TW")), Option.some(locale("zh-Hant")));
    assert.deepStrictEqual(parentOf(locale("zh-HK")), Option.some(locale("zh-Hant")));
    assert.deepStrictEqual(parentOf(locale("sr-ME")), Option.some(locale("sr-Latn")));
    assert.deepStrictEqual(fallbackChain(locale("zh-TW")), locales("zh-TW", "zh-Hant"));
    assert.deepStrictEqual(fallbackChain(locale("zh-HK")), locales("zh-HK", "zh-Hant"));
    assert.deepStrictEqual(fallbackChain(locale("sr-ME")), locales("sr-ME", "sr-Latn"));
    assert.deepStrictEqual(fallbackChain(locale("zh-CN")), locales("zh-CN", "zh"));
    assert.deepStrictEqual(fallbackChain(locale("sr-RS")), locales("sr-RS", "sr"));
  });

  it("drops a locale's extensions as one step", () => {
    assert.deepStrictEqual(fallbackChain(locale("en-t-m0-true")), locales("en-t-m0-true", "en"));
    assert.deepStrictEqual(
      fallbackChain(locale("de-t-en-us-m0-true")),
      locales("de-t-en-us-m0-true", "de"),
    );
    assert.deepStrictEqual(
      fallbackChain(locale("en-u-ca-buddhist")),
      locales("en-u-ca-buddhist", "en"),
    );
    assert.deepStrictEqual(
      fallbackChain(locale("en-AU-u-ca-buddhist")),
      locales("en-AU-u-ca-buddhist", "en-AU", "en-001", "en"),
    );
    assert.deepStrictEqual(fallbackChain(locale("en-x-private")), locales("en-x-private", "en"));
  });
});

describe("platform identifiers", () => {
  it("maps to Apple identifiers", () => {
    assert.deepStrictEqual(
      Array.map(locales("en", "pt-BR", "zh-Hans", "es-419", "de-DE-u-co-phonebk"), appleIdentifier),
      ["en", "pt-BR", "zh-Hans", "es-419", "de-DE"],
    );
  });

  it("maps to Android qualifiers", () => {
    assert.deepStrictEqual(
      Array.map(locales("en", "pt-BR", "zh-Hans", "zh-Hant-TW", "es-419"), androidQualifier),
      ["en", "pt-rBR", "b+zh+Hans", "b+zh+Hant+TW", "b+es+419"],
    );
    assert.deepStrictEqual(
      Array.map(locales("he", "iw-IL", "id", "yi", "he-Latn"), androidQualifier),
      ["iw", "iw-rIL", "in", "ji", "b+iw+Latn"],
    );
  });
});
