import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { assert, describe, it } from "@effect/vitest";
import { Locale, parentLocales, parentOf } from "@thomasfosterau/effect-l10n/Locale";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as R from "effect/Record";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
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

const lineage = (locale: Locale): Array<Locale> =>
  Option.match(parentOf(locale), {
    onNone: () => [locale],
    onSome: (p) => [locale, ...lineage(p)],
  });

/** What negotiating one tag should give: its nearest CLDR ancestor among the locales. */
const expected = (locales: ReadonlyArray<string>, requested: string): string | undefined =>
  Option.getOrUndefined(Arr.findFirst(lineage(tag(requested)), (l) => Arr.contains(locales, l)));

interface Runtime {
  readonly negotiate: (requested: ReadonlyArray<string>) => string | undefined;
  readonly loadLocale: (locale: string) => Promise<void>;
}

const runtimeOf = Effect.fn("runtimeOf")(function* (locales: ReadonlyArray<string>) {
  const path = yield* Path.Path;
  const dir = yield* writeTree(
    yield* emit([{ id: "m", locales: R.fromEntries(Arr.map(locales, (l) => [l, "x"] as const)) }]),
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
          Arr.forEach(["en-AU", "en-GB", "de-AT"], (l) => assert.notInclude(module, `"${l}"`));
          assert.include(
            files["internal.js"] ?? "",
            `const chains = {"en-AU":["en-001"],"en-GB":["en-001"],"de-AT":["de"]};`,
          );

          const { messages } = yield* load(regional);
          const d = "2006-01-02";
          const colour = messages["colour"];
          const format = (locale: string) => colour?.({ d }, { locale, bidiIsolation: "none" });
          // Inherited text, with the date in the requested locale's format.
          const dateIn = (locale: string) => Str.split(format(locale) ?? "", ": ")[1];
          assert.match(format("en") ?? "", /^Color: /);
          assert.match(format("en-AU") ?? "", /^Colour: /);
          assert.match(format("en-GB") ?? "", /^Colour: /);
          assert.match(format("de-AT") ?? "", /^Farbe: /);
          assert.notStrictEqual(dateIn("en-AU"), dateIn("en"));
          assert.notStrictEqual(dateIn("de-AT"), dateIn("de"));
        }),
    );

    scoped.effect("loads an inherited locale's module from where it falls back to", () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const files = yield* emit(regional, { layout: "split" });
        assert.deepStrictEqual(
          Arr.sort(
            Arr.filter(R.keys(files), (f) => /^messages\/[^/]+\/colour\.js$/.test(f)),
            Str.Order,
          ),
          ["messages/de/colour.js", "messages/en-001/colour.js", "messages/en/colour.js"],
        );
        const dir = yield* writeTree(files);
        const runtime = yield* importFrom<Runtime>(path.join(dir, "runtime.js"));
        const split = yield* importFrom<R.ReadonlyRecord<string, Compiled>>(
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
        const tags = Arr.dedupe([...R.keys(parentLocales), ...R.values(parentLocales)]);
        const mismatches = yield* Effect.forEach(
          projects,
          (locales) =>
            Effect.map(runtimeOf(locales), (runtime) =>
              Arr.filter(
                Arr.map(tags, (t) => ({
                  locales,
                  requested: t,
                  found: runtime.negotiate([t]),
                  want: expected(locales, t),
                })),
                ({ found, want }) => found !== want,
              ),
            ),
          { concurrency: 1 },
        );
        assert.deepStrictEqual(Arr.flatten(mismatches), []);
      }),
    );
  });
});
