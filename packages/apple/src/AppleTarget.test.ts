import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { assert, describe, it } from "@effect/vitest";
import * as Testing from "@thomasfosterau/effect-l10n/compiler/Testing";
import { expectGoldenTree } from "@thomasfosterau/effect-l10n-testing";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { Options, target } from "./AppleTarget";
import { emit, project } from "./__fixtures__/harness";
import { Catalog, simulate } from "./__fixtures__/simulator";

const platform = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);

const findings = (source: string) =>
  Effect.gen(function* () {
    const lowered = yield* project([{ id: "m", locales: { en: source } }]);
    const message = yield* Effect.fromOption(Array.head(lowered.messages));
    const options = yield* Schema.decodeEffect(Options)({});

    return Array.map(target.check?.(message, options) ?? [], (unsupported) => unsupported.feature);
  });

const fixture: ReadonlyArray<Testing.Source> = [
  {
    id: "notes.quoted",
    description: 'Quotes, "escapes" and */ in a comment',
    locales: {
      en: 'She said "100% done"\\{ok\\}\n{#link href=|https://example.com/a(b)|}docs{/link} & <tags>',
      fr: "Elle a dit « 100 % fini » {#b}gras{/b}",
    },
  },
  {
    id: "notes.count",
    locales: {
      en: ".input {$n :integer} .match $n one {{{$n} note & more}} * {{{$n} notes, 50% read}}",
      fr: ".input {$n :integer} .match $n one {{{$n} note}} * {{{$n} notes}}",
    },
  },
];

/** The keys each locale has in the String Catalog. */
const written = (files: Record.ReadonlyRecord<string, string>, locales: ReadonlyArray<string>) =>
  Effect.map(Schema.decodeUnknownEffect(Catalog)(files["Localizable.xcstrings"]), ({ strings }) =>
    Array.map(locales, (locale) =>
      Array.filter(Record.keys(strings), (key) =>
        Record.has(strings[key]?.localizations ?? {}, locale),
      ),
    ),
  );

describe("AppleTarget", () => {
  it.effect("says what Swift can call a message", () =>
    Effect.gen(function* () {
      const typed = yield* Schema.decodeEffect(Options)({});
      const plain = yield* Schema.decodeEffect(Options)({ swift: false });
      assert.deepStrictEqual(target.accessors?.("basket.items_left", typed), [
        '"basket.items_left"',
        "Basket.itemsLeft",
      ]);
      assert.deepStrictEqual(target.accessors?.("greeting", typed), ['"greeting"', ".greeting"]);
      assert.deepStrictEqual(target.accessors?.("theme.default", typed), [
        '"theme.default"',
        "Theme.`default`",
        "Theme.default",
      ]);
      assert.deepStrictEqual(target.accessors?.("greeting", plain), ['"greeting"']);
    }),
  );

  it.effect("decodes its options with defaults", () =>
    Effect.gen(function* () {
      const decoded = yield* Schema.decodeEffect(Options)({});
      assert.deepStrictEqual(decoded, {
        formats: ["xcstrings"],
        table: "Localizable",
        swift: { name: "L10n", bundle: "main", access: "public", resource: false },
        markup: "strip",
        bidiIsolation: "default",
      });
      const off = yield* Schema.decodeEffect(Options)({ swift: false });
      assert.isFalse(off.swift);
    }),
  );

  it.layer(Layer.merge(platform, Testing.reference))((scoped) => {
    scoped.effect("emits the golden tree for the fixture, in each format", () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const golden = (name: string) => path.join(import.meta.dirname, "__golden__", name);
        yield* expectGoldenTree(
          yield* emit(fixture, { formats: ["xcstrings", "strings"], swift: false }),
          golden("strip"),
        );
        yield* expectGoldenTree(
          yield* emit(fixture, {
            table: "Notes",
            markup: "markdown",
            bidiIsolation: "none",
            swift: { name: "Strings", bundle: "module", access: "internal" },
          }),
          golden("markdown"),
        );
      }),
    );

    scoped.effect("leaves the Swift out when `swift` is false", () =>
      Effect.gen(function* () {
        const files = yield* emit(fixture, { formats: ["strings"], swift: false });
        assert.deepStrictEqual(Array.sort(Record.keys(files), String.Order), [
          "en.lproj/Localizable.strings",
          "en.lproj/Localizable.stringsdict",
          "fr.lproj/Localizable.strings",
          "fr.lproj/Localizable.stringsdict",
        ]);
      }),
    );

    scoped.effect("gives a resource its own text in whichever locale it is shown", () =>
      Effect.gen(function* () {
        const sources: ReadonlyArray<Testing.Source> = [
          {
            id: "sent",
            locales: {
              en: ".input {$g :string} .match $g f {{{$who} sent her {$n :integer} {$what}}} * {{{$who} sent their {$n :integer} {$what}}}",
              // Its arguments the other way round, a plural of its own, and no gender.
              fr: ".input {$n :integer} .match $n one {{{$what} de {$who}}} * {{{$n} fois {$what} de {$who}}}",
            },
          },
        ];
        const options = yield* Schema.decodeEffect(Options)({
          bidiIsolation: "none",
          swift: { resource: true },
        });
        const files = yield* emit(sources, { bidiIsolation: "none", swift: { resource: true } });
        const catalog = yield* Schema.decodeUnknownEffect(Catalog)(files["Localizable.xcstrings"]);
        const lowered = yield* project(sources);
        const message = yield* Effect.fromOption(Array.head(lowered.messages));
        const params = { g: "f", who: "Ana", what: "100%", n: 2 };
        const shown = yield* Effect.forEach(
          Array.cartesian(["en", "fr"], ["en", "fr"]),
          ([locale, shownIn]) => simulate(catalog, message, locale, params, options, { shownIn }),
          { concurrency: 1 },
        );
        assert.deepStrictEqual(shown, [
          "Ana sent her 2 100%",
          "2 fois 100% de Ana",
          // French doesn't ask for the gender, so English has its default.
          "Ana sent their 2 100%",
          "2 fois 100% de Ana",
        ]);
      }),
    );

    scoped.effect("writes only what a regional variant overrides", () =>
      Effect.gen(function* () {
        const sources: ReadonlyArray<Testing.Source> = [
          { id: "colour", locales: { en: "Color", "en-001": "Colour" } },
          { id: "hello", locales: { en: "Hello", "en-AU": "G'day" } },
          {
            id: "items",
            locales: { en: ".input {$n :integer} .match $n one {{one item}} * {{{$n} items}}" },
          },
        ];
        const variants = { "en-001": "en", "en-AU": "en-001", "en-GB": "en-001" };
        const all = ["colour", "hello", "items"];

        const served = yield* emit(sources, {}, { variants });
        assert.deepStrictEqual(yield* written(served, ["en", "en-001", "en-AU", "en-GB"]), [
          all,
          ["colour"],
          ["hello"],
          [],
        ]);
        assert.include(served["L10nSupport.swift"], '"en-AU": ["en-001", "en"]');
        assert.notInclude(served["Localizable.xcstrings"], "needs_review");

        // A layer has no table, so each variant carries what it takes from it.
        const layered = yield* emit(sources, {}, { variants, layers: ["en-001"] });
        assert.deepStrictEqual(yield* written(layered, ["en", "en-001", "en-AU", "en-GB"]), [
          all,
          [],
          ["colour", "hello"],
          ["colour"],
        ]);
        assert.include(layered["L10nSupport.swift"], '"en-AU": ["en"]');
        assert.notInclude(layered["Localizable.xcstrings"], "needs_review");

        // Without accessors nothing looks along the chain.
        const raw = yield* emit(sources, { swift: false }, { variants });
        assert.deepStrictEqual(yield* written(raw, ["en-AU"]), [all]);
      }),
    );

    scoped.effect("fails when two messages become the same accessor", () =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(
          emit([
            { id: "user-name", locales: { en: "a" } },
            { id: "user_name", locales: { en: "b" } },
          ]),
        );
        assert.strictEqual(error._tag, "TargetError");
      }),
    );

    scoped.effect("fails when a root accessor clashes with a generated helper", () =>
      Effect.gen(function* () {
        const errors = yield* Effect.forEach(
          ["localization", "withLocalization", "withTimeZone"],
          (id) => Effect.flip(emit([{ id, locales: { en: "a" } }])),
          { concurrency: 1 },
        );
        Array.forEach(errors, (error) => assert.strictEqual(error._tag, "TargetError"));
        const nested = yield* emit([
          { id: "nested.localization", locales: { en: "a" } },
          { id: "nested.withLocalization", locales: { en: "b" } },
        ]);
        assert.isTrue(nested["L10n.swift"] !== undefined);
      }),
    );
  });

  it.effect("reports what Foundation can't do as the reference does", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* findings(".input {$n :number select=ordinal} .match $n one {{st}} * {{th}}"),
        [],
      );
      assert.deepStrictEqual(
        yield* findings(
          ".input {$n :number minimumFractionDigits=1} .match $n one {{one}} * {{other}}",
        ),
        [],
      );
      assert.deepStrictEqual(
        yield* findings(
          ".input {$n :number minimumFractionDigits=$d} .match $n one {{one}} * {{other}}",
        ),
        ["plural selection on $n with an option set by a variable"],
      );
      assert.deepStrictEqual(
        yield* findings(
          ".input {$n :number select=ordinal roundingPriority=morePrecision maximumSignificantDigits=2} .match $n one {{st}} * {{th}}",
        ),
        ["plural selection on $n with roundingPriority or trailingZeroDisplay"],
      );
      assert.deepStrictEqual(yield* findings("{$n :number minimumFractionDigits=$digits}"), [
        ":number option minimumFractionDigits set by a variable",
      ]);
      assert.deepStrictEqual(yield* findings("{$n :unit unit=furlong}"), [
        ":unit with these options",
        ":unit unit furlong",
      ]);
      assert.deepStrictEqual(yield* findings("{$n :number roundingMode=halfTrunc}"), [
        ":number roundingMode halfTrunc",
      ]);
      assert.deepStrictEqual(
        yield* findings(
          ".input {$n :integer} .match $n one {{{$n :currency currency=EUR}}} * {{x}}",
        ),
        [],
      );
      assert.deepStrictEqual(
        yield* findings(
          ".local $who = {$names :l10n:list} {{{$who}, {$n :l10n:relativeTime unit=day}}}",
        ),
        [],
      );
      assert.deepStrictEqual(
        yield* findings("{$names :l10n:list type=unit} {$n :l10n:relativeTime unit=$unit}"),
        [":l10n:relativeTime option unit set by a variable"],
      );
      assert.deepStrictEqual(
        yield* findings(".local $who = {$names :l10n:list} {{{$who :string}}}"),
        [":string of a list"],
      );
    }),
  );

  it.effect("reads dates in the project's time zone, and `input` ones in their own", () =>
    Effect.gen(function* () {
      const sources = [
        { id: "at", locales: { en: "{|2026-01-02T15:04:06| :time}" } },
        { id: "input", locales: { en: "{|2026-01-02T15:04:06| :time timeZone=input}" } },
        {
          id: "offset",
          locales: { en: "{|2026-01-02T15:04:06+09:00| :time timeZone=input}" },
        },
      ];
      const support = (yield* emit(sources, {}, { timeZone: "Asia/Tokyo" }))["L10nSupport.swift"];
      assert.include(support, 'zoneOverride.get() ?? TimeZone(identifier: "Asia/Tokyo")');
      const files = yield* emit(sources);
      assert.notInclude(files["L10nSupport.swift"], "Asia/Tokyo");
      const swift = files["L10n.swift"];
      assert.include(swift, 'date(literal: "2026-01-02T15:04:06"), template: "jmm", timeZone: nil');
      assert.include(
        swift,
        'date(literal: "2026-01-02T15:04:06", in: TimeZone(identifier: "UTC")), template: "jmm", timeZone: "UTC"',
      );
      assert.include(swift, 'template: "jmm", timeZone: "+09:00"');
    }),
  );

  it.effect("names the accessor for each locale's resources the same", () =>
    Effect.gen(function* () {
      const files = yield* emit(fixture);
      const swift = files["L10n.swift"] ?? "";
      assert.include(swift, "public enum Notes {");
      assert.include(swift, "public static func quoted() -> String {");
      assert.include(swift, "public static func count(n: Int) -> String {");
      assert.isTrue(Option.isSome(Option.fromUndefinedOr(files["L10nSupport.swift"])));
    }),
  );
});
