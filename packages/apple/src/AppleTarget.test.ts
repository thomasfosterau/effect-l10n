import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { assert, describe, it } from "@effect/vitest";
import { expectGoldenTree } from "@thomasfosterau/effect-l10n-testing";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as R from "effect/Record";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { Options, target } from "./AppleTarget";
import { emit, project, type Source } from "./__fixtures__/harness";

const platform = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);

const findings = (source: string) =>
  Effect.gen(function* () {
    const lowered = yield* project([{ id: "m", locales: { en: source } }]);
    const message = yield* Effect.fromOption(Arr.head(lowered.messages));
    const options = yield* Schema.decodeEffect(Options)({});
    return Arr.map(target.check?.(message, options) ?? [], (u) => u.feature);
  });

const fixture: ReadonlyArray<Source> = [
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

describe("AppleTarget", () => {
  it.effect("decodes its options with defaults", () =>
    Effect.gen(function* () {
      const decoded = yield* Schema.decodeEffect(Options)({});
      assert.deepStrictEqual(decoded, {
        formats: ["xcstrings"],
        table: "Localizable",
        swift: { name: "L10n", bundle: "main", access: "public" },
        markup: "strip",
        bidiIsolation: "default",
      });
      const off = yield* Schema.decodeEffect(Options)({ swift: false });
      assert.isFalse(off.swift);
    }),
  );

  it.layer(platform)((scoped) => {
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
        assert.deepStrictEqual(Arr.sort(R.keys(files), Str.Order), [
          "en.lproj/Localizable.strings",
          "en.lproj/Localizable.stringsdict",
          "fr.lproj/Localizable.strings",
          "fr.lproj/Localizable.stringsdict",
        ]);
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
        Arr.forEach(errors, (error) => assert.strictEqual(error._tag, "TargetError"));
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
        [":l10n:list type unit", ":l10n:relativeTime option unit set by a variable"],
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
