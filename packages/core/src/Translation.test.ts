import { assert, describe, it } from "@effect/vitest";
import { expectGoldenTree, layer as files } from "@thomasfosterau/effect-l10n-testing";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as JsonSchema from "effect/JsonSchema";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { expectTypeOf } from "vite-plus/test";
import * as Catalog from "./Catalog";
import { MessageId } from "./Catalog";
import { type Diagnostic, MarkupMismatch, Reason } from "./Diagnostic";
import { optionalKey } from "./internal/optional";
import { Locale } from "./Locale";
import * as Message from "./Message";
import * as Mf from "./Mf";
import { parseResult } from "./messageformat/Parser";
import {
  type Checked,
  type Complete,
  type Missing,
  type WellFormed,
  File,
  hashContext,
  hashSource,
  index,
  lookup,
  make,
  partial,
  resolve,
  type Source,
  Translation,
  updateHashes,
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
  Array.map(diagnostics, (diagnostic) => diagnostic.code);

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

  it("counts a percentage's categories, which an option can't change", () => {
    const progress = source("progress", ".input {$p :percent} .match $p one {{a}} * {{{$p}}}");
    const pl = translation(progress, "pl", progress.source);
    assert.deepStrictEqual(codes(validate(progress, pl)), ["missing-plural-category"]);
    const ordinal = translation(
      progress,
      "pl",
      ".input {$p :percent select=ordinal} .match $p one {{a}} * {{{$p}}}",
    );
    assert.deepStrictEqual(codes(validate(progress, ordinal)), ["missing-plural-category"]);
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
    const greeting = source("greeting", "{#b}Hi {$name}{/b}", false, 10);
    // 👋🏽 is one grapheme of four code units; {$name} counts 7; markup counts nothing.
    assert.deepStrictEqual(
      validate(greeting, translation(greeting, "de", "{#b}👋🏽 {$name}{/b}")),
      [],
    );
    assert.deepStrictEqual(
      codes(validate(greeting, translation(greeting, "de", "{#b}Hallo {$name}{/b}"))),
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
      Array.map(diagnostics, (diagnostic) => [
        diagnostic.code,
        diagnostic.messageId,
        diagnostic.locale,
      ]),
      [
        ["extra-translation", "removed", "de"],
        ["missing-translation", "items", "fr"],
      ],
    );
  });

  it("applies severity overrides to missing translations", () => {
    const locales = { sourceLocale: "en", chains: { de: ["de", "en"] }, partial: [] };
    assert.deepStrictEqual(validateAll([items], [], locales, { "missing-translation": "off" }), []);
    const [finding] = validateAll([items], [], locales, { "missing-translation": "warning" });
    assert.strictEqual(finding?.code, "missing-translation");
    assert.strictEqual(finding?.severity, "warning");
  });
});

const where = (diagnostics: ReadonlyArray<Diagnostic>) =>
  Array.map(diagnostics, (diagnostic) => [
    diagnostic.code,
    diagnostic.messageId,
    diagnostic.locale,
  ]);

const stale = (diagnostics: ReadonlyArray<Diagnostic>) =>
  where(Array.filter(diagnostics, (diagnostic) => diagnostic.code === "stale-translation"));

describe("markup", () => {
  const terms = source("terms", "Read our {#link}terms{/link}{#br /}");
  const mismatch = (text: string) =>
    Array.map(validate(terms, translation(terms, "de", text)), (diagnostic) => diagnostic.reason);

  it("must be the source's, in any order and number", () => {
    assert.deepStrictEqual(mismatch("{#br /}{#link}AGB{/link}{#br /} lesen"), []);
    assert.deepStrictEqual(mismatch("{#lnk}AGB{/lnk} lesen{#br /}"), [
      new MarkupMismatch({ missing: ["link"], unknown: ["lnk"] }),
    ]);
    assert.deepStrictEqual(mismatch("AGB lesen"), [
      new MarkupMismatch({ missing: ["link", "br"], unknown: [] }),
    ]);
  });
});

describe("untranslated", () => {
  const save = source("save", "Save");
  const locales = {
    sourceLocale: "en",
    chains: { de: ["de", "en"], "sr-Latn": ["sr-Latn", "en"], "en-AU": ["en-AU", "en"] },
    partial: ["en-AU"],
  };
  const check = (
    of: Source,
    locale: string,
    state: Translation["state"] = "new",
    assumedState = false,
  ) =>
    where(
      validateAll(
        [of],
        [
          new Translation(
            Struct.assign(translation(of, locale, of.source), { state, assumedState }),
          ),
        ],
        locales,
        { "missing-translation": "off" },
      ),
    );

  it("reports the source text in another language until someone vouches for it", () => {
    assert.deepStrictEqual(check(save, "de"), [["untranslated", "save", "de"]]);
    assert.deepStrictEqual(check(save, "sr-Latn", "translated", true), [
      ["untranslated", "save", "sr-Latn"],
    ]);
    assert.deepStrictEqual(check(save, "de", "reviewed"), []);
    assert.deepStrictEqual(check(save, "de", "translated"), []);
  });

  it("allows it in the source's own language, and where there is nothing to translate", () => {
    assert.deepStrictEqual(check(save, "en-AU"), []);
    assert.deepStrictEqual(check(source("brand", "Acme", true), "de"), []);
    assert.deepStrictEqual(check(source("ratio", "{$done :number} / {$total :number}"), "de"), []);
  });
});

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

const isStale = Reason.guards.StaleTranslation;

/** What each stale finding says changed. */
const changes = (diagnostics: ReadonlyArray<Diagnostic>) =>
  Array.filterMap(diagnostics, ({ reason }) =>
    isStale(reason) ? Result.succeed(reason.changed) : Result.failVoid,
  );

describe("requiresReview", () => {
  const legal: Source = { ...source("legal", "Terms"), requiresReview: true };
  const inState = (state: Translation["state"], assumedState = false) =>
    new Translation(
      Struct.assign(translation(legal, "de", "Bedingungen"), { state, assumedState }),
    );

  const check = (each: Translation) => codes(validate(legal, each));

  it("holds for a translation nobody has vouched for, and only where it is asked for", () => {
    const unreviewed = [inState("new"), inState("stale"), inState("translated", true)];
    const vouchedFor = [inState("translated"), inState("reviewed"), inState("final")];
    assert.deepStrictEqual(
      Array.map(unreviewed, check),
      Array.map(unreviewed, () => ["unreviewed-translation"]),
    );
    assert.deepStrictEqual(Array.flatMap(vouchedFor, check), []);
    assert.deepStrictEqual(validate(source("legal", "Terms"), inState("new")), []);
  });
});

const directory = new URL("../schema/", import.meta.url).pathname;
const Json = Schema.fromJsonString(Schema.Json, { space: 2 });

describe("File", () => {
  it.layer(files)((scoped) => {
    scoped.effect("has the JSON Schema the package publishes", () => {
      const { schema } = JsonSchema.toDocumentDraft07(
        Schema.toJsonSchemaDocument(File, { onExcessProperty: "error" }),
      );
      const document = {
        $schema: JsonSchema.META_SCHEMA_URI_DRAFT_07,
        title: "effect-l10n translations",
        ...schema,
      };
      return Effect.flatMap(Schema.encodeUnknownEffect(Json)(document), (json) =>
        expectGoldenTree({ "translations.json": `${json}\n` }, directory),
      );
    });
  });
});

describe("staleness", () => {
  const text = ".input {$n :number minimumFractionDigits=1 style=percent} {{Up {$n}}}";
  const up = source("up", text);
  // What 0.2.0 wrote for this text and for "Colour", kept as literals so that a
  // change in Effect's hash fails here and not in a project's files.
  const legacy = "c5c91c44";
  const legacyColour = "3d8421ed";
  const locales = {
    sourceLocale: "en",
    chains: { de: ["de", "en"], "en-001": ["en-001", "en"], "en-AU": ["en-AU", "en-001", "en"] },
    partial: ["en-001", "en-AU"],
  };
  it("ignores how the same message is written", () => {
    const de = translation(up, "de", text);
    const same = [
      ".input  { $n  :number  minimumFractionDigits=|1|  style=percent }  {{Up {$n}}}",
      ".input {$n :number style=percent minimumFractionDigits=1}\n{{Up {$n}}}",
    ];
    const different = [text.replace("Up", "Up "), text.replace("=1", "=2")];
    const check = (written: string) => changes(validate(source("up", written), de));
    assert.deepStrictEqual(Array.map(same, check), [[], []]);
    assert.deepStrictEqual(Array.map(different, check), [[["text"]], [["text"]]]);
  });

  it("hashes in the documented format", () => {
    // FNV-1a's published 64-bit vectors, then "Hi" worked out from ADR 0021.
    assert.strictEqual(hashContext(), "1:cbf29ce484222325");
    assert.strictEqual(hashContext("a"), "1:af63dc4c8601ec8c");
    assert.strictEqual(hashContext("foobar"), "1:85944171f73967e8");
    assert.strictEqual(hashSource("Hi"), "1:289105773a0f71de");
  });

  it("reads an unversioned hash by the text it was made from", () => {
    const de = translation(up, "de", text, legacy);
    assert.deepStrictEqual(changes(validate(up, de)), []);
    assert.deepStrictEqual(changes(validate(source("up", `${text} `), de)), [["text"]]);
  });

  it("updates an unversioned hash that is current, and no other", () => {
    const colour = source("colour", "Color");
    const translations = [
      translation(up, "de", text, legacy),
      translation(colour, "de", "Farbe", "00000000"),
      translation(colour, "en-001", "Colour"),
      translation(colour, "en-AU", "Colour, mate", legacyColour),
    ];
    assert.deepStrictEqual(
      Array.map(
        updateHashes([up, colour], translations, locales),
        (updateHash) => updateHash.sourceHash,
      ),
      [hashSource(text), "00000000", hashSource("Color"), hashSource("Colour")],
    );
  });

  it("says whether the text, the context or both changed", () => {
    const now = { ...up, context: "On a chart" };
    const { contextHash: _, ...fields } = translation(up, "de", text);
    const made = (context: string, sourceHash = hashSource(text)) =>
      new Translation({ ...fields, sourceHash, contextHash: hashContext(context) });
    const check = (translated: Translation) => changes(validate(now, translated));
    assert.deepStrictEqual(check(made("On a chart")), []);
    assert.deepStrictEqual(check(made("In a menu")), [["context"]]);
    assert.deepStrictEqual(check(made("")), [["context"]]);
    assert.deepStrictEqual(check(made("In a menu", hashSource("Up"))), [["text", "context"]]);
    // Never recorded, so current.
    assert.deepStrictEqual(check(translation(up, "de", text)), []);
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

const catalog = Catalog.make({
  greeting: Message.make("Hello, {$name}!"),
  checkout: {
    total: Message.make("Total: {$amount :number}"),
    note: Message.make("Thanks", { id: "thanks" }),
  },
  brand: Message.make("Acme", { doNotTranslate: true }),
  logo: Mf.message`Acme`.pipe(Message.annotate({ id: "logo.text", doNotTranslate: true })),
});

type C = typeof catalog;

describe("make", () => {
  it("types its keys by the catalog's IDs, without do-not-translate messages", () => {
    expectTypeOf<Catalog.Ids<C>>().toEqualTypeOf<
      "greeting" | "checkout.total" | "thanks" | "brand" | "logo.text"
    >();
    expectTypeOf<keyof Complete<C>>().toEqualTypeOf<"greeting" | "checkout.total" | "thanks">();
  });

  it("requires every message of a complete locale", () => {
    expectTypeOf<{
      readonly greeting: string;
      readonly "checkout.total": string;
    }>().not.toExtend<Complete<C>>();
    expectTypeOf<Missing<C, { readonly greeting: string }>>().toEqualTypeOf<{
      readonly "checkout.total has no translation": never;
      readonly "thanks has no translation": never;
    }>();
    expectTypeOf<
      Missing<
        C,
        { readonly greeting: string; readonly "checkout.total": string; readonly thanks: string }
      >
    >().toEqualTypeOf<unknown>();
  });

  it("rejects a key the catalog doesn't have, or doesn't translate", () => {
    type Extra = { readonly extra: "Extra" };
    expectTypeOf<Checked<C, Extra>["extra"]>().toEqualTypeOf<{
      readonly "extra isn't a message of the catalog that needs translating": never;
    }>();
    expectTypeOf<Extra>().not.toExtend<Checked<C, Extra>>();
    type Brand = { readonly brand: "Acme" };
    expectTypeOf<Brand>().not.toExtend<Checked<C, Brand>>();
  });

  it("rejects a variable the source doesn't read, in text or a fragment", () => {
    type Wrong = { readonly greeting: "Hallo, {$nom}!" };
    expectTypeOf<Checked<C, Wrong>["greeting"]>().toEqualTypeOf<{
      readonly "$nom isn't a variable of greeting": never;
    }>();
    expectTypeOf<Wrong>().not.toExtend<Checked<C, Wrong>>();
    const fragment = Mf.t`Hallo, ${Mf.param("nom")}!`;
    type Fragment = { readonly greeting: typeof fragment };
    expectTypeOf<Fragment>().not.toExtend<Checked<C, Fragment>>();
    const translator = () => fragment;
    type Translator = { readonly greeting: typeof translator };
    expectTypeOf<Translator>().not.toExtend<Checked<C, Translator>>();
    type Right = { readonly greeting: "Hallo, {$name}!"; readonly thanks: "Danke" };
    expectTypeOf<Right>().toExtend<Checked<C, Right>>();
  });

  it("rejects a locale that isn't shaped like a tag", () => {
    type Tags = "de" | "en-AU" | "zh-Hant-TW" | "es-419" | "sl-rozaj-1994";
    expectTypeOf<{ readonly [L in Tags]: WellFormed<L> }[Tags]>().toEqualTypeOf<unknown>();
    expectTypeOf<WellFormed<"de_CH">>().toEqualTypeOf<{
      readonly "de_CH isn't a BCP 47 language tag": never;
    }>();
    type Malformed = "" | "d" | "german-" | "de--CH" | "de-CH " | "1de" | "de-Switzerland";
    expectTypeOf<
      { readonly [L in Malformed]: unknown extends WellFormed<L> ? L : never }[Malformed]
    >().toEqualTypeOf<never>();
    // A tag known only at run time is the loader's to check.
    expectTypeOf<WellFormed<string>>().toEqualTypeOf<unknown>();
    expectTypeOf<WellFormed<Locale>>().toEqualTypeOf<unknown>();
  });

  it("marks each translation final", () => {
    const de = make(catalog, "de", {
      greeting: "Hallo, {$name}!",
      "checkout.total": "Summe: {$amount :number}",
      thanks: "Danke",
    });
    assert.deepStrictEqual(de.messages["thanks"], { source: "Danke", state: "final" });
    assert.strictEqual(de.locale, "de");
  });

  it("writes fragments, and functions of the source's variables, as MF2", () => {
    const de = make(catalog, "de", {
      greeting: ({ name }) => Mf.t`Hallo, ${name}!`,
      "checkout.total": ({ amount }) => Mf.t`Summe: ${Mf.integer(amount)}`,
      thanks: Mf.t`Danke`,
    });
    assert.deepStrictEqual(
      Record.map(de.messages, (entry) => (Predicate.isString(entry) ? entry : entry.source)),
      {
        greeting: "Hallo, {$name}!",
        "checkout.total": "Summe: {$amount :integer}",
        thanks: "Danke",
      },
    );
  });

  it("takes any subset of the messages for a partial locale", () => {
    assert.deepStrictEqual(partial(catalog, "de-AT", { thanks: "Dankeschön" }), {
      locale: "de-AT",
      messages: { thanks: { source: "Dankeschön", state: "final" } },
    });
  });
});
