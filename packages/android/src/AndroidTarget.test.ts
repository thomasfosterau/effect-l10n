import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { assert, describe, it } from "@effect/vitest";
import * as Testing from "@thomasfosterau/effect-l10n/compiler/Testing";
import { expectGoldenTree } from "@thomasfosterau/effect-l10n-testing";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { Options, target } from "./AndroidTarget";
import { emit, project } from "./__fixtures__/harness";
import { readTable } from "./__fixtures__/simulator";

const platform = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);

const kotlin = { package: "com.example.l10n" };

const decodeOptions = Schema.decodeEffect(Options);

const findings = (source: string, options: typeof Options.Encoded = { kotlin: false }) =>
  Effect.gen(function* () {
    const lowered = yield* project([{ id: "m", locales: { en: source } }]);
    const decoded = yield* decodeOptions(options);

    return Array.flatMap(lowered.messages, (message) =>
      Array.map(target.check?.(message, decoded) ?? [], (unsupported) => unsupported.feature),
    );
  });

const fixture: ReadonlyArray<Testing.Source> = [
  {
    id: "notes.quoted",
    description: 'Quotes, "escapes" and */ in a comment -- all of them-',
    locales: {
      en: 'She said "100% done"\\{ok\\}\n{#link href=|https://example.com/?a=1&b="2"|}it\'s here{/link} & <tags>',
      "pt-BR": "Ela disse {#b}100%{/b} {#term key=|a<b|}pronto{/term}",
    },
  },
  {
    id: "notes.count",
    locales: {
      en: ".input {$n :integer} .match $n 0 {{No notes}} one {{{$n} note & more}} * {{{$n} notes, 50% read}}",
      "pt-BR": ".input {$n :integer} .match $n one {{{$n} nota}} * {{{$n} notas}}",
    },
  },
  {
    id: "notes.by",
    locales: {
      en: ".input {$g :string} .match $g f {{{$who} wrote her note}} * {{{$who} wrote their note}}",
      "pt-BR": "Nota de {$who}",
    },
  },
];

/** Why messages with these IDs can't be emitted. */
const detailsOf = (ids: ReadonlyArray<string>, options: typeof Options.Encoded) =>
  Effect.map(
    Effect.flip(
      emit(
        Array.map(ids, (id) => ({ id, locales: { en: id } })),
        options,
      ),
    ),
    (error) => [error._tag, "details" in error ? error.details : ""],
  );

describe("AndroidTarget", () => {
  it.effect("decodes its options with defaults", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* decodeOptions({ kotlin }), {
        kotlin: { package: "com.example.l10n", name: "L10n", access: "public", compose: false },
        file: "strings",
        prefix: "",
        markup: "strip",
        bidiIsolation: "default",
      });
      const bad = yield* Effect.flip(decodeOptions({ kotlin: { package: "com.1x; import y" } }));
      assert.strictEqual(bad._tag, "SchemaError");
    }),
  );

  it.effect("says what an app can call a message", () =>
    Effect.gen(function* () {
      const typed = yield* decodeOptions({ kotlin, prefix: "app_" });
      assert.deepStrictEqual(target.accessors?.("basket.items_left", typed), [
        "string.app_basket_items_left",
        "plurals.app_basket_items_left",
        "string/app_basket_items_left",
        "plurals/app_basket_items_left",
        "Basket.itemsLeft",
      ]);
      const plain = yield* decodeOptions({ kotlin: false });
      assert.deepStrictEqual(target.accessors?.("greeting", plain), [
        "string.greeting",
        "plurals.greeting",
        "string/greeting",
        "plurals/greeting",
      ]);
      assert.isTrue(target.accessors?.("greeting", typed).includes(".greeting"));
    }),
  );

  it.layer(platform)((scoped) => {
    scoped.effect("emits the golden tree for the fixture, with each kind of markup", () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const golden = (name: string) => path.join(import.meta.dirname, "__golden__", name);
        yield* expectGoldenTree(yield* emit(fixture, { kotlin: false }), golden("strip"));
        yield* expectGoldenTree(
          yield* emit(
            fixture,
            {
              kotlin: {
                package: "com.example.notes.text",
                namespace: "com.example.notes",
                name: "Strings",
                access: "internal",
                compose: true,
              },
              file: "notes",
              prefix: "notes_",
              markup: "html",
              bidiIsolation: "none",
            },
            { timeZone: "Asia/Tokyo" },
          ),
          golden("html"),
        );
      }),
    );
  });

  it.effect("writes a table per locale, with Android's qualifiers", () =>
    Effect.gen(function* () {
      const sources: ReadonlyArray<Testing.Source> = [
        {
          id: "hello",
          locales: { en: "Hello", "pt-BR": "Olá", "sr-Latn": "Zdravo", he: "שלום", id: "Halo" },
        },
      ];
      const files = yield* emit(sources, { kotlin: false });
      assert.deepStrictEqual(Array.sort(Record.keys(files), String.Order), [
        "res/values-b+sr+Latn/strings.xml",
        "res/values-in/strings.xml",
        "res/values-iw/strings.xml",
        "res/values-pt-rBR/strings.xml",
        "res/values/strings.xml",
        "res/xml/locales_config.xml",
      ]);
      assert.include(files["res/xml/locales_config.xml"], '<locale android:name="he" />');
    }),
  );

  it.effect("labels the default table's language unless it is English", () =>
    Effect.gen(function* () {
      const files = yield* emit([{ id: "hello", locales: { de: "Hallo", en: "Hello" } }], {
        kotlin,
      });
      const strings = Record.map(
        Record.filter(files, (_, path) => path.endsWith("strings.xml")),
        (xml) => readTable(xml).strings,
      );
      assert.deepStrictEqual(strings, {
        "res/values/strings.xml": { l10n_localization: "de", hello: "Hallo" },
        "res/values-de/strings.xml": { l10n_localization: "de", hello: "Hallo" },
        "res/values-en/strings.xml": { l10n_localization: "en", hello: "Hello" },
      });
    }),
  );

  it.effect("gives every table every resource, of the same type", () =>
    Effect.gen(function* () {
      const files = yield* emit(fixture, { kotlin });
      const en = readTable(files["res/values/strings.xml"] ?? "");
      const pt = readTable(files["res/values-pt-rBR/strings.xml"] ?? "");
      assert.sameMembers([...Record.keys(en.strings)], [...Record.keys(pt.strings)]);
      assert.sameMembers([...Record.keys(en.plurals)], [...Record.keys(pt.plurals)]);
    }),
  );

  it.effect("writes a message that isn't translated once", () =>
    Effect.gen(function* () {
      const files = yield* emit(
        [
          { id: "brand", doNotTranslate: true, locales: { en: "Basket", de: "Basket" } },
          // Its text is English, with English plurals, in every table.
          {
            id: "units",
            doNotTranslate: true,
            locales: Record.map(
              { en: "", pl: "" },
              () => ".input {$n :integer} .match $n one {{{$n} unit}} * {{{$n} units}}",
            ),
          },
        ],
        { kotlin: false },
      );
      assert.include(
        files["res/values/strings.xml"],
        '<string name="brand" translatable="false">Basket</string>',
      );
      assert.notInclude(files["res/values-de/strings.xml"], "brand");
      assert.include(
        files["res/values/strings.xml"],
        '<plurals name="units" translatable="false">',
      );
      assert.notInclude(files["res/values-pl/strings.xml"], "units");
    }),
  );

  it.effect(
    "gives an untranslated plural its table's categories, or an accessor that chooses",
    () =>
      Effect.gen(function* () {
        const sources = [
          {
            id: "units",
            locales: { en: ".input {$n :integer} .match $n one {{{$n} unit}} * {{{$n} units}}" },
          },
          { id: "served", locales: { en: "Yes", pl: "Tak" } },
        ];
        const raw = yield* emit(sources, { kotlin: false });
        const table = readTable(raw["res/values-pl/strings.xml"] ?? "");
        assert.deepStrictEqual(table.plurals["units"], {
          one: "%1$s unit",
          few: "%1$s units",
          many: "%1$s units",
          other: "%1$s units",
        });
        const files = yield* emit(sources, { kotlin });
        const accessor = files["kotlin/com/example/l10n/L10n.kt"] ?? "";
        assert.match(accessor, /"pl" -> \{[^]*cardinal\([^]*, "en"\)/);
      }),
  );

  it.effect("fails when two messages need one name", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* detailsOf(["user.name", "user_name"], { kotlin: false }), [
        "TargetError",
        "message user.name and message user_name both need the resource name user_name",
      ]);
      assert.deepStrictEqual(yield* detailsOf(["l10n_localization"], { kotlin }), [
        "TargetError",
        "the accessors and message l10n_localization both need the resource name l10n_localization",
      ]);
      assert.deepStrictEqual(yield* detailsOf(["user.firstName", "user.first_name"], { kotlin }), [
        "TargetError",
        "messages user.firstName and user.first_name both become L10n.User.firstName",
      ]);
    }),
  );

  it.effect("names parameters and objects so that nothing hides what the code uses", () =>
    Effect.gen(function* () {
      const files = yield* emit(
        [
          { id: "string.when", locales: { en: "{$res} {$class} {$at :date}" } },
          { id: "r.x", locales: { en: "x" } },
        ],
        { kotlin },
      );
      const source = files["kotlin/com/example/l10n/L10n.kt"];
      assert.include(source, "public object String {");
      assert.include(
        source,
        "public fun `when`(res: Resources, res2: kotlin.String, `class`: kotlin.String, at: Instant): kotlin.String {",
      );
      assert.include(source, "com.example.l10n.R.string.string_when");
    }),
  );

  it.effect("reports what Android's ICU can't do as the reference does", () =>
    Effect.gen(function* () {
      const ordinary = [
        ".input {$n :number select=ordinal} .match $n one {{st}} * {{th}}",
        ".input {$n :number minimumFractionDigits=1} .match $n one {{one}} * {{other}}",
        "{$n :number roundingMode=halfTrunc}",
        "{$n :unit unit=stone}",
        "{$names :l10n:list} {$n :l10n:relativeTime unit=day}",
        "{#link href=$url}x{/link}",
      ];
      assert.deepStrictEqual(
        Array.flatten(
          yield* Effect.forEach(ordinary, (text) => findings(text), { concurrency: 1 }),
        ),
        [],
      );
      assert.deepStrictEqual(
        yield* findings(
          ".input {$n :number minimumFractionDigits=$d} .match $n one {{one}} * {{other}}",
        ),
        ["plural selection on $n with an option set by a variable"],
      );
      assert.deepStrictEqual(yield* findings("{$n :number roundingMode=halfCeil}"), [
        ":number roundingMode halfCeil",
      ]);
      assert.deepStrictEqual(yield* findings("{$n :unit unit=petabyte}"), [":unit unit petabyte"]);
      assert.deepStrictEqual(
        yield* findings("{#link href=$url}x{/link}", { kotlin: false, markup: "html" }),
        ["markup #link option href set by a variable"],
      );
    }),
  );
});
