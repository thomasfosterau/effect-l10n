import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { assert, describe, it } from "@effect/vitest";
import { Locale, parentLocales, parentOf } from "@thomasfosterau/effect-l10n/Locale";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { type Compiled, emit, importFrom, load, writeTree } from "./__fixtures__/harness";

class LoadFailed extends Schema.TaggedError<LoadFailed, { readonly brand: unique symbol }>()(
  "LoadFailed",
  { locale: Schema.String, cause: Schema.Unknown },
) {}

const platform = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);

const tag = Schema.decodeSync(Locale);

/** `en` text, an `en-001` override that `en-AU` and `en-GB` inherit, and a date in every locale. */
const regional = [
  {
    id: "colour",
    locales: {
      en: "Color: {$d :date}",
      "en-001": "Colour: {$d :date}",
      "en-AU": "Colour: {$d :date}",
      "en-GB": "Colour: {$d :date}",
      de: "Farbe: {$d :date}",
      "de-AT": "Farbe: {$d :date}",
    },
  },
];

/** English text served in other locales, a German text identical to it, and regional inheritance. */
const crossLanguage = [
  {
    id: "items",
    locales: {
      en: ".input {$count :number} .match $count one {{One item}} * {{{$count} items}}",
      fr: ".input {$count :number} .match $count one {{One item}} * {{{$count} items}}",
      lv: ".input {$count :number} .match $count one {{One item}} * {{{$count} items}}",
      ar: ".input {$count :number} .match $count one {{One item}} * {{{$count} items}}",
      de: ".input {$count :number} .match $count one {{One item}} * {{{$count} items}}",
    },
    from: { fr: "en", lv: "en", ar: "en" },
  },
  {
    id: "when",
    locales: {
      en: "{$d :date}",
      fr: "{$d :date}",
      "en-001": "{$d :date}",
      "en-AU": "{$d :date}",
    },
    from: { fr: "en", "en-AU": "en-001" },
  },
];

/** English fallback text takes English plurals, numbers, dates and direction; own text keeps its locale. */
const checkCrossLanguage = (
  items: (locale: string, count: number) => string | undefined,
  when: (locale: string) => string | undefined,
  arParts: ReadonlyArray<Record.ReadonlyRecord<string, unknown>>,
) => {
  assert.strictEqual(items("fr", 0), "0 items");
  assert.strictEqual(items("fr", 1.5), "1.5 items");
  assert.strictEqual(items("lv", 21), "21 items");
  assert.strictEqual(items("ar", 2), "2 items");
  // A translation identical to its source is still German.
  assert.strictEqual(items("de", 1.5), "1,5 items");
  assert.strictEqual(when("fr"), when("en"));
  // Regional inheritance still formats in the requested locale.
  assert.notStrictEqual(when("en-AU"), when("en"));
  assert.isFalse(Array.some(arParts, (part) => part["type"] === "bidiIsolation"));
  assert.strictEqual(
    Option.getOrUndefined(Array.findFirst(arParts, (part) => part["type"] === "number"))?.[
      "locale"
    ],
    "en",
  );
};

const lineage = (locale: Locale): Array<Locale> =>
  Option.match(parentOf(locale), {
    onNone: () => [locale],
    onSome: (part) => [locale, ...lineage(part)],
  });

/** What negotiating one tag should give: its nearest CLDR ancestor among the locales. */
const expected = (locales: ReadonlyArray<string>, requested: string): string | undefined =>
  Option.getOrUndefined(
    Array.findFirst(lineage(tag(requested)), (locale) => Array.contains(locales, locale)),
  );

interface Runtime {
  readonly negotiate: (requested: ReadonlyArray<string>) => string | undefined;
  readonly loadLocale: (locale: string) => Promise<void>;
}

const runtimeOf = Effect.fn("runtimeOf")(function* (locales: ReadonlyArray<string>) {
  const path = yield* Path.Path;
  const dir = yield* writeTree(
    yield* emit([
      {
        id: "m",
        locales: Record.fromEntries(Array.map(locales, (locale) => [locale, "x"] as const)),
      },
    ]),
  );
  return yield* importFrom<Runtime>(path.join(dir, "runtime.js"));
});

describe("regional fallback", () => {
  it.layer(platform)((scoped) => {
    scoped.effect(
      "lists only locales with text of their own, formatting in the requested one",
      () =>
        Effect.gen(function* () {
          const files = yield* emit(regional);
          const module = files["messages/colour.js"] ?? "";
          assert.include(module, `"en-001": _1`);
          Array.forEach(["en-AU", "en-GB", "de-AT"], (line) =>
            assert.notInclude(module, `"${line}"`),
          );
          assert.include(
            files["internal.js"] ?? "",
            `const chains = {"en-AU":["en-001"],"en-GB":["en-001"],"de-AT":["de"]};`,
          );

          const { messages } = yield* load(regional);
          const digits = "2006-01-02";
          const colour = messages["colour"];
          const format = (locale: string) =>
            colour?.({ d: digits }, { locale, bidiIsolation: "none" });
          // Inherited text, with the date in the requested locale's format.
          const dateIn = (locale: string) => String.split(format(locale) ?? "", ": ")[1];
          assert.match(format("en") ?? "", /^Color: /);
          assert.match(format("en-AU") ?? "", /^Colour: /);
          assert.match(format("en-GB") ?? "", /^Colour: /);
          assert.match(format("de-AT") ?? "", /^Farbe: /);
          assert.notStrictEqual(dateIn("en-AU"), dateIn("en"));
          assert.notStrictEqual(dateIn("de-AT"), dateIn("de"));
        }),
    );

    scoped.effect("formats cross-language fallback text in its own locale, in every layout", () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const inline = (yield* load(crossLanguage)).messages;
        checkCrossLanguage(
          (locale, count) => inline["items"]?.({ count }, { locale }),
          (locale) => inline["when"]?.({ d: "2006-01-02" }, { locale, bidiIsolation: "none" }),
          inline["items"]?.parts({ count: 2 }, { locale: "ar" }) ?? [],
        );

        const splitDir = yield* writeTree(yield* emit(crossLanguage, { layout: "split" }));
        const runtime = yield* importFrom<Runtime>(path.join(splitDir, "runtime.js"));
        const split = yield* importFrom<Record.ReadonlyRecord<string, Compiled>>(
          path.join(splitDir, "messages.js"),
        );
        yield* Effect.forEach(
          ["fr", "lv", "ar", "de", "en-AU"],
          (locale) =>
            Effect.tryPromise({
              try: () => runtime.loadLocale(locale),
              catch: (cause) => new LoadFailed({ locale, cause }),
            }),
          { concurrency: 1 },
        );
        checkCrossLanguage(
          (locale, count) => split["items"]?.({ count }, { locale }),
          (locale) => split["when"]?.({ d: "2006-01-02" }, { locale, bidiIsolation: "none" }),
          split["items"]?.parts({ count: 2 }, { locale: "ar" }) ?? [],
        );

        const perLocaleDir = yield* writeTree(yield* emit(crossLanguage, { layout: "perLocale" }));
        const tree = (locale: string) =>
          importFrom<Record.ReadonlyRecord<string, Compiled>>(
            path.join(perLocaleDir, "messages", `${locale}.js`),
          );
        const trees: Record.ReadonlyRecord<string, Record.ReadonlyRecord<string, Compiled>> = {
          en: yield* tree("en"),
          fr: yield* tree("fr"),
          lv: yield* tree("lv"),
          ar: yield* tree("ar"),
          de: yield* tree("de"),
          "en-AU": yield* tree("en-AU"),
        };
        checkCrossLanguage(
          (locale, count) => trees[locale]?.["items"]?.({ count }, { locale }),
          (locale) =>
            trees[locale]?.["when"]?.({ d: "2006-01-02" }, { locale, bidiIsolation: "none" }),
          trees["ar"]?.["items"]?.parts({ count: 2 }, { locale: "ar" }) ?? [],
        );
      }),
    );

    scoped.effect("loads an inherited locale's module from where it falls back to", () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const files = yield* emit(regional, { layout: "split" });
        assert.deepStrictEqual(
          Array.sort(
            Array.filter(Record.keys(files), (key) => /^messages\/[^/]+\/colour\.js$/.test(key)),
            String.Order,
          ),
          ["messages/de/colour.js", "messages/en-001/colour.js", "messages/en/colour.js"],
        );
        const dir = yield* writeTree(files);
        const runtime = yield* importFrom<Runtime>(path.join(dir, "runtime.js"));
        const split = yield* importFrom<Record.ReadonlyRecord<string, Compiled>>(
          path.join(dir, "messages.js"),
        );
        yield* Effect.tryPromise({
          try: () => runtime.loadLocale("en-AU"),
          catch: (cause) => new LoadFailed({ locale: "en-AU", cause }),
        });
        const { messages } = yield* load(regional);
        const params = { d: "2006-01-02" };
        assert.strictEqual(
          split["colour"]?.(params, { locale: "en-AU" }),
          messages["colour"]?.(params, { locale: "en-AU" }),
        );
      }),
    );

    scoped.effect("negotiates along CLDR parents", () =>
      Effect.gen(function* () {
        const withGroup = yield* runtimeOf(["en", "en-001", "en-AU", "de"]);
        assert.strictEqual(withGroup.negotiate(["en-NZ"]), "en-001");
        assert.strictEqual(withGroup.negotiate(["en-at"]), "en-001");
        assert.strictEqual(withGroup.negotiate(["en-US"]), "en");
        assert.strictEqual(withGroup.negotiate(["de-CH"]), "de");
        const regionsOnly = yield* runtimeOf(["en", "en-AU", "en-GB"]);
        assert.strictEqual(regionsOnly.negotiate(["en-NZ"]), "en");
        assert.strictEqual(regionsOnly.negotiate(["en-GB"]), "en-GB");
        assert.strictEqual(regionsOnly.negotiate(["fr", "en-au"]), "en-AU");
      }),
    );

    scoped.effect("negotiates every CLDR parent entry as the parents order it", () =>
      Effect.gen(function* () {
        const projects = [
          ["en", "de"],
          ["en", "en-001", "en-AU"],
          ["en", "en-GB", "en-DE"],
          ["en-US", "en-150", "es", "es-MX", "pt-BR"],
          ["fr", "es-419", "pt", "pt-AO", "zh-Hant-HK"],
          ["de", "en-AU", "es-AR", "pt-PT"],
        ];
        const tags = Array.dedupe([...Record.keys(parentLocales), ...Record.values(parentLocales)]);
        const mismatches = yield* Effect.forEach(
          projects,
          (locales) =>
            Effect.map(runtimeOf(locales), (runtime) =>
              Array.filter(
                Array.map(tags, (text) => ({
                  locales,
                  requested: text,
                  found: runtime.negotiate([text]),
                  want: expected(locales, text),
                })),
                ({ found, want }) => found !== want,
              ),
            ),
          { concurrency: 1 },
        );
        assert.deepStrictEqual(Array.flatten(mismatches), []);
      }),
    );
  });
});
