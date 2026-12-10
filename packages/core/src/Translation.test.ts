import { assert, describe, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { MessageId } from "./Catalog";
import type { Diagnostic } from "./Diagnostic";
import { optionalKey } from "./internal/optional";
import { Locale } from "./Locale";
import { parseResult } from "./messageformat/Parser";
import {
  forLocale,
  hashSource,
  index,
  lookup,
  resolve,
  type Source,
  Translation,
  validate,
  validateAll,
} from "./Translation";

const parse = (source: string) =>
  Result.match(parseResult(source), {
    onFailure: (error) => assert.fail(error.message),
    onSuccess: (message) => message,
  });

const source = (id: string, text: string, doNotTranslate = false, maxLength?: number): Source => ({
  id,
  source: text,
  message: parse(text),
  doNotTranslate,
  ...optionalKey("maxLength", Option.fromUndefinedOr(maxLength)),
});

const translation = (
  of: Source,
  locale: string,
  text: string,
  sourceHash = hashSource(of.source),
) =>
  new Translation({
    messageId: Schema.decodeSync(MessageId)(of.id),
    locale: Schema.decodeSync(Locale)(locale),
    source: text,
    message: parse(text),
    state: "translated",
    sourceHash,
  });

const codes = (diagnostics: ReadonlyArray<{ readonly code: string }>) =>
  Arr.map(diagnostics, (d) => d.code);

const items = source(
  "items",
  ".input {$count :number} .match $count one {{{$count} item for {$name}}} * {{{$count} items for {$name}}}",
);

describe("validate", () => {
  it("accepts a faithful translation", () => {
    const de = translation(
      items,
      "de",
      ".input {$count :number} .match $count one {{{$count} Artikel für {$name}}} * {{{$count} Artikel für {$name}}}",
    );
    assert.deepStrictEqual(validate(items, de), []);
  });

  it("reports unknown and missing variables", () => {
    const de = translation(
      items,
      "de",
      ".input {$count :number} .match $count one {{{$count} Artikel für {$user}}} * {{{$count} Artikel}}",
    );
    assert.deepStrictEqual(codes(validate(items, de)), ["unknown-variable", "missing-variable"]);
  });

  it("reports a selector read through another function", () => {
    const de = translation(
      items,
      "de",
      ".input {$count :string} .match $count one {{{$count} {$name}}} * {{{$count} {$name}}}",
    );
    assert.deepStrictEqual(codes(validate(items, de)), ["selector-mismatch"]);
  });

  it("follows a selector through declarations without a function", () => {
    const aliased = source(
      "aliased",
      ".input {$n :integer} .local $m = {$n} .match $m one {{one}} * {{{$n}}}",
    );
    const de = translation(aliased, "de", ".input {$n :integer} .match $n one {{eins}} * {{{$n}}}");
    assert.deepStrictEqual(validate(aliased, de), []);
    const mismatched = translation(
      aliased,
      "de",
      ".input {$n :string} .local $m = {$n} .match $m one {{eins}} * {{{$n}}}",
    );
    assert.deepStrictEqual(codes(validate(aliased, mismatched)), ["selector-mismatch"]);
  });

  it("reports the target locale's missing plural categories", () => {
    const pl = translation(
      items,
      "pl",
      ".input {$count :number} .match $count one {{{$count} {$name}}} * {{{$count} {$name}}}",
    );
    const [finding] = validate(items, pl);
    assert.strictEqual(finding?.code, "missing-plural-category");
    assert.deepStrictEqual(
      finding?.reason._tag === "MissingPluralCategory" ? finding.reason.categories : [],
      ["few", "many"],
    );
  });

  it("skips exact selection and counts ordinal categories", () => {
    const exact = source(
      "exact",
      ".input {$n :number select=exact} .match $n 1 {{one}} * {{{$n}}}",
    );
    assert.deepStrictEqual(
      validate(
        exact,
        translation(
          exact,
          "pl",
          ".input {$n :number select=exact} .match $n 1 {{jeden}} * {{{$n}}}",
        ),
      ),
      [],
    );
    const ordinal = source(
      "place",
      ".input {$n :number select=ordinal} .match $n one {{{$n}st}} two {{{$n}nd}} few {{{$n}rd}} * {{{$n}th}}",
    );
    assert.deepStrictEqual(validate(ordinal, translation(ordinal, "en", ordinal.source)), []);
    assert.deepStrictEqual(
      codes(
        validate(
          ordinal,
          translation(
            ordinal,
            "en",
            ".input {$n :number select=ordinal} .match $n one {{{$n}st}} * {{{$n}th}}",
          ),
        ),
      ),
      ["missing-plural-category"],
    );
  });

  it("reports a stale translation", () => {
    const de = translation(items, "de", items.source, "00000000");
    assert.deepStrictEqual(codes(validate(items, de)), ["stale-translation"]);
  });

  it("reports a translation longer than its maxLength", () => {
    const checkout = source("checkout", "Checkout", false, 8);
    assert.deepStrictEqual(validate(checkout, translation(checkout, "de", "Kasse")), []);
    const [finding] = validate(checkout, translation(checkout, "de", "Zur Kasse gehen"));
    assert.strictEqual(finding?.code, "too-long");
    assert.strictEqual(finding?.severity, "warning");
    assert.deepStrictEqual(
      finding?.reason._tag === "TooLong" ? [finding.reason.length, finding.reason.maxLength] : [],
      [15, 8],
    );
  });

  it("measures the longest variant, by grapheme, with placeholders at their source length", () => {
    const greeting = source("greeting", "Hi {$name}", false, 10);
    // 👋🏽 is one grapheme of four code units; {$name} counts 7; markup counts nothing.
    assert.deepStrictEqual(
      validate(greeting, translation(greeting, "de", "{#b}👋🏽 {$name}{/b}")),
      [],
    );
    assert.deepStrictEqual(
      codes(validate(greeting, translation(greeting, "de", "Hallo {$name}"))),
      ["too-long"],
    );
    const counted = source(
      "counted",
      ".input {$n :number} .match $n one {{one}} * {{many}}",
      false,
      5,
    );
    assert.deepStrictEqual(
      codes(
        validate(
          counted,
          translation(counted, "de", ".input {$n :number} .match $n one {{eins}} * {{mehrere}}"),
        ),
      ),
      ["too-long"],
    );
  });

  it("applies severity overrides", () => {
    const de = translation(items, "de", items.source, "00000000");
    assert.deepStrictEqual(validate(items, de, { "stale-translation": "off" }), []);
    const [finding] = validate(items, de, { "stale-translation": "error" });
    assert.strictEqual(finding?.severity, "error");
  });
});

describe("validateAll", () => {
  const brand = source("brand", "Acme", true);
  const removed = source("removed", "Gone");

  it("reports extra and missing translations, but not do-not-translate ones", () => {
    const diagnostics = validateAll(
      [items, brand],
      [translation(items, "de", items.source), translation(removed, "de", "Weg")],
      { sourceLocale: "en", chains: { de: ["de", "en"], fr: ["fr", "en"] }, partial: [] },
    );
    assert.deepStrictEqual(
      Arr.map(diagnostics, (d) => [d.code, d.messageId, d.locale]),
      [
        ["extra-translation", "removed", "de"],
        ["missing-translation", "items", "fr"],
      ],
    );
  });
});

const where = (diagnostics: ReadonlyArray<Diagnostic>) =>
  Arr.map(diagnostics, (d) => [d.code, d.messageId, d.locale]);

const stale = (diagnostics: ReadonlyArray<Diagnostic>) =>
  where(Arr.filter(diagnostics, (d) => d.code === "stale-translation"));

describe("validateAll with regional variants", () => {
  const colour = source("colour", "Color");
  const greeting = source("greeting", "Hi, {$name}!");
  const locales = {
    sourceLocale: "en",
    chains: {
      "en-001": ["en-001", "en"],
      "en-AU": ["en-AU", "en-001", "en"],
      "en-GB": ["en-GB", "en-001", "en"],
      "de-CH": ["de-CH", "de", "en"],
      de: ["de", "en"],
    },
    partial: ["en-001", "en-AU", "en-GB"],
  };
  it("doesn't report what a partial locale inherits", () => {
    const layer = translation(colour, "en-001", "Colour");
    const au = translation(greeting, "en-AU", "G'day, {$name}!", hashSource(greeting.source));
    const de = [translation(colour, "de", "Farbe"), translation(greeting, "de", "Hallo, {$name}!")];
    assert.deepStrictEqual(
      validateAll([colour, greeting], [layer, au, ...de], locales, {
        "missing-translation": "error",
      }),
      [],
    );
  });

  it("reports a full locale only when its whole chain, source excepted, has nothing", () => {
    const de = translation(colour, "de", "Farbe");
    assert.deepStrictEqual(where(validateAll([colour, greeting], [de], locales)), [
      ["missing-translation", "greeting", "de-CH"],
      ["missing-translation", "greeting", "de"],
    ]);
  });

  it("reports an override as stale when the text it was made from changes", () => {
    const layer = translation(colour, "en-001", "Colour", hashSource("Colour (old)"));
    const au = translation(colour, "en-AU", "Colour mate", hashSource("Colour"));
    const gb = translation(colour, "en-GB", "Colour, old chap", hashSource(colour.source));
    assert.deepStrictEqual(stale(validateAll([colour], [layer, au, gb], locales)), [
      ["stale-translation", "colour", "en-001"],
      ["stale-translation", "colour", "en-GB"],
    ]);
  });

  it("checks an override against the source when its chain has nothing", () => {
    const changed = source("greeting", "Hello, {$name}!");
    const au = translation(greeting, "en-AU", "G'day, {$name}!");
    assert.deepStrictEqual(stale(validateAll([changed], [au], locales)), [
      ["stale-translation", "greeting", "en-AU"],
    ]);
  });

  it("treats a translation with no recorded hash as current", () => {
    const { sourceHash: _, ...fields } = translation(colour, "en-AU", "Colour");
    const au = new Translation(fields);
    assert.deepStrictEqual(validate(colour, au, {}, "Colour (changed)"), []);
  });
});

describe("index", () => {
  it("keeps a locale's first translation of a message", () => {
    const first = translation(items, "fr", items.source);
    const second = translation(items, "fr", "{$count}");
    const indexed = index([first, second]);
    assert.deepStrictEqual(lookup(indexed, "fr", "items"), Option.some(first));
    assert.isTrue(Option.isNone(lookup(indexed, "fr", "constructor")));
    assert.isTrue(Option.isNone(lookup(indexed, "de", "items")));
  });
});

describe("resolve", () => {
  it("takes the first locale in the chain with a translation", () => {
    const fr = translation(items, "fr", items.source);
    const indexed = index([fr]);
    assert.deepStrictEqual(resolve(indexed, "items", ["fr-CA", "fr", "en"]), Option.some(fr));
    assert.isTrue(Option.isNone(resolve(indexed, "items", ["de", "en"])));
  });
});

describe("forLocale", () => {
  it("marks TypeScript-maintained translations final", () => {
    assert.deepStrictEqual(forLocale("en-GB", { items: "{$count} things" }), {
      locale: "en-GB",
      messages: { items: { source: "{$count} things", state: "final" } },
    });
  });
});
