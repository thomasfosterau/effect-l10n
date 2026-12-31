import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { assert, describe, it } from "@effect/vitest";
import type * as Lowering from "@thomasfosterau/effect-l10n/compiler/Lowering";
import * as Testing from "@thomasfosterau/effect-l10n/compiler/Testing";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { emit, project } from "./__fixtures__/harness";
import { Catalog, simulate } from "./__fixtures__/simulator";

const platform = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);

const options = { bidiIsolation: "default", markup: "strip" } as const;

/**
 * English text served in other locales through their fallback chain, a
 * German translation identical to its source, and `en-AU` inheriting `en-001`.
 */
const sources: ReadonlyArray<Testing.Source> = [
  {
    id: "items",
    locales: {
      en: ".input {$count :number} .match $count one {{One item}} * {{{$count} items}}",
      // A translation identical to its source is still German.
      de: ".input {$count :number} .match $count one {{One item}} * {{{$count} items}}",
    },
  },
  {
    id: "place",
    locales: {
      en: ".input {$place :integer select=ordinal} .match $place one {{{$place}st}} two {{{$place}nd}} few {{{$place}rd}} * {{{$place}th}}",
    },
  },
  {
    id: "guests",
    locales: { en: "Guests: {$names :l10n:list}" },
  },
  {
    id: "welcome",
    locales: { en: "Welcome, {$names :l10n:list}", ar: "مرحبا، {$names :l10n:list}" },
  },
  {
    id: "when",
    locales: { en: "{$d :date}", de: "{$d :date}", "en-001": "{$d :date}" },
  },
  // Makes the other locales served, so the messages above fall back to `en` in them.
  {
    id: "served",
    locales: { en: "a", de: "b", "en-001": "c", fr: "d", lv: "e", ar: "f", "en-AU": "g" },
  },
];

const settings: Testing.Settings = { variants: { "en-001": "en", "en-AU": "en-001" } };

const messageOf = (lowered: Lowering.Project, id: string) =>
  Effect.fromOption(Array.findFirst(lowered.messages, (message) => message.id === id));

const dateUtc = DateTime.toDateUtc(DateTime.makeUnsafe("2006-01-02T00:00:00Z"));

describe("cross-language fallback text", () => {
  it.layer(Layer.mergeAll(platform, Testing.reference))((scoped) => {
    scoped.effect("formats in its own locale: plurals, numbers and dates", () =>
      Effect.gen(function* () {
        const lowered = yield* project(sources, settings);
        const files = yield* emit(sources, {}, settings);
        const catalog = yield* Schema.decodeUnknownEffect(Catalog)(files["Localizable.xcstrings"]);
        const items = yield* messageOf(lowered, "items");
        const when = yield* messageOf(lowered, "when");
        const at = (
          message: typeof items,
          locale: string,
          params: Testing.Params,
          ancestors: ReadonlyArray<string> = [],
        ) => simulate(catalog, message, locale, params, options, { ancestors });

        // English text in `fr` and `lv` selects English plural categories.
        assert.strictEqual(yield* at(items, "fr", { count: 0 }), "0 items");
        assert.strictEqual(yield* at(items, "lv", { count: 21 }), "21 items");
        // Apple's plural rules read an integer count, so 1.5 selects as 1 —
        // English's `one`, where French would also say `one`.
        assert.strictEqual(yield* at(items, "fr", { count: 1.5 }), "One item");
        assert.strictEqual(yield* at(items, "ar", { count: 2 }), "2 items");
        assert.strictEqual(yield* at(items, "en", { count: 0 }), "0 items");
        // A date in fallback text formats as the text's locale; regional
        // inheritance keeps the requested locale, so `en-AU` dates as Australian.
        assert.strictEqual(
          yield* at(when, "fr", { d: dateUtc }),
          yield* at(when, "en", { d: dateUtc }),
        );
        // A translation identical to its source still formats in its own locale.
        assert.notStrictEqual(
          yield* at(when, "de", { d: dateUtc }),
          yield* at(when, "en", { d: dateUtc }),
        );
        assert.notStrictEqual(
          yield* at(when, "en-AU", { d: dateUtc }, ["en-001", "en"]),
          yield* at(when, "en", { d: dateUtc }),
        );
      }),
    );

    scoped.effect("picks an accessor-decided ordinal by the text's locale", () =>
      Effect.gen(function* () {
        const lowered = yield* project(sources, settings);
        const files = yield* emit(sources, {}, settings);
        const catalog = yield* Schema.decodeUnknownEffect(Catalog)(files["Localizable.xcstrings"]);
        const place = yield* messageOf(lowered, "place");
        // English ordinal rules in `fr`: 2 is `two`, where French says `other`.
        assert.strictEqual(yield* simulate(catalog, place, "fr", { place: 2 }, options), "2nd");
        assert.strictEqual(yield* simulate(catalog, place, "en", { place: 2 }, options), "2nd");
        assert.strictEqual(yield* simulate(catalog, place, "en", { place: 4 }, options), "4th");
      }),
    );

    scoped.effect("the accessor formats cross-language text in the text's locale", () =>
      Effect.gen(function* () {
        const files = yield* emit(sources, {}, settings);
        const swift = files["L10n.swift"] ?? "";
        const accessor = (name: string) => {
          const at = swift.indexOf(`static func ${name}`);
          const next = swift.indexOf("static func", at + 1);
          return swift.slice(at, next === -1 ? undefined : next);
        };
        // The fallback locales share one case, formatting in `en`: its
        // plural rules pick the resource's variation and the category of an
        // accessor-decided selector, and its locale formats the values.
        assert.match(accessor("items"), /case "(?:ar|fr|lv)", "(?:ar|fr|lv)", "(?:ar|fr|lv)":/);
        assert.include(accessor("items"), 'let __locale = Locale(identifier: "en")');
        assert.include(accessor("items"), '__localization, "en")');
        assert.include(accessor("place"), 'ordinal: true, "en")');
        // The source locale's own text keeps the runtime's localization.
        assert.include(accessor("items"), "__localization)");
        // `en-AU` inherits within the language, so it keeps its own formatting.
        assert.notInclude(accessor("when"), 'case "en-AU"');
        assert.include(accessor("when"), '__localization, "en")');
      }),
    );

    scoped.effect("runs fallback text left to right in a right-to-left locale", () =>
      Effect.gen(function* () {
        const files = yield* emit(sources, {}, settings);
        const catalog = yield* Schema.decodeUnknownEffect(Catalog)(files["Localizable.xcstrings"]);
        // The Arabic entry of the English fallback text is the English one,
        // marked `needs_review`, with no right-to-left isolate baked in.
        const guests = catalog.strings["guests"]?.localizations ?? {};
        assert.deepStrictEqual(guests["ar"]?.stringUnit.value, guests["en"]?.stringUnit.value);
        assert.strictEqual(guests["ar"]?.stringUnit.state, "needs_review");
        assert.strictEqual(guests["en"]?.stringUnit.state, "translated");
        assert.notInclude(guests["ar"]?.stringUnit.value ?? "", "\u2067");
        // The accessors: a list in Arabic's own text joins right to left,
        // the English fallback served in `ar` does not.
        const swift = files["L10n.swift"] ?? "";
        const accessor = (name: string) => {
          const at = swift.indexOf(`static func ${name}`);
          const next = swift.indexOf("static func", at + 1);
          return swift.slice(at, next === -1 ? undefined : next);
        };
        assert.include(accessor("welcome"), 'case "ar":');
        assert.include(accessor("welcome"), "rightToLeft: true");
        assert.notInclude(accessor("guests"), "rightToLeft: true");
      }),
    );
  });
});
