import * as Testing from "@thomasfosterau/effect-l10n/compiler/Testing";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import { type Options, target } from "../src/I18nextTarget";

const messages: ReadonlyArray<Testing.Source> = [
  {
    id: "cart.items",
    locales: {
      en: ".input {$count :integer} .match $count one {{{$count} item}} * {{{$count} items}}",
      pl: ".input {$count :integer} .match $count one {{{$count} produkt}} few {{{$count} produkty}} many {{{$count} produktów}} * {{{$count} produktu}}",
    },
  },
  {
    id: "greeting",
    locales: { en: "{#b}Hello{/b}, {$name}!", pl: "{#b}Cześć{/b}, {$name}!" },
  },
];

const File = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String));

/** Formats as i18next does, as far as the target uses it. */
const load = Effect.fnUntraced(function* ({ files, options }: Testing.Output<typeof Options>) {
  const texts = yield* Effect.all(
    Object.fromEntries(
      Object.entries(files).map(([path, text]) => [path, Schema.decodeEffect(File)(text)]),
    ),
  );

  return (id: string, locale: string, params: Testing.Params) =>
    Effect.sync(() => {
      const table = texts[`${locale}/${options.namespace}.json`] ?? {};
      const category = new Intl.PluralRules(locale).select(Number(params["count"]));
      const text = table[`${id}_${category}`] ?? table[id] ?? id;
      return text.replaceAll(
        /\{\{(\w+)(, number)?(\(maximumFractionDigits: 0\))?\}\}/g,
        (_, name: string, number?: string, whole?: string) =>
          number === undefined
            ? String(params[name])
            : new Intl.NumberFormat(
                locale,
                whole === undefined ? {} : { maximumFractionDigits: 0 },
              ).format(Number(params[name])),
      );
    });
});

/** Everything the target reports about a message, by its ID. */
const findings = (text: string) =>
  Effect.runPromise(
    Effect.map(Testing.project(target, [{ id: "m", locales: { en: text } }]), (project) =>
      Array.flatMap(project.messages, (m) =>
        Array.map(target.check?.(m, { namespace: "app" }) ?? [], (u) => u.feature),
      ),
    ),
  );

describe("the i18next target", () => {
  it("emits the golden files", async () => {
    const files = await Effect.runPromise(Testing.emit(target, { namespace: "app" }, messages));
    expect(Object.keys(files)).toEqual(["en/app.json", "pl/app.json"]);
    await expect(files["en/app.json"]).toMatchFileSnapshot("golden/en/app.json");
    await expect(files["pl/app.json"]).toMatchFileSnapshot("golden/pl/app.json");
  });

  it("formats as the reference does", async () => {
    const cases = [
      ...Testing.samples(),
      ...messages.flatMap((source) =>
        Object.keys(source.locales).flatMap((locale) =>
          [0, 1, 2, 5, 22, 1000].map((count) => ({
            source,
            locale,
            params: { count, name: "Ana" },
          })),
        ),
      ),
    ];
    const report = await Effect.runPromise(
      Testing.compare({ target, options: {}, load, bidiIsolation: "none" }, cases).pipe(
        Effect.provide(Testing.reference),
      ),
    );
    expect(report.mismatches).toEqual([]);
    // Most samples need more than i18next has, so check that some ran.
    expect(report.compared).toBeGreaterThan(400);
  });

  it("reports what i18next can't do", async () => {
    expect(await findings(".input {$n :integer} .match $n one {{one}} * {{other}}")).toEqual([
      "plural selection on $n",
    ]);
    expect(
      await findings(
        ".input {$count :integer select=ordinal} .match $count one {{one}} * {{other}}",
      ),
    ).toEqual(["ordinal selection on $count"]);
    expect(await findings("{$n :number minimumFractionDigits=2} \\{\\{x\\}\\}")).toEqual([
      "options of :number",
      "text that i18next reads as a placeholder",
    ]);
  });

  it("fails when two messages need one key", async () => {
    const error = await Effect.runPromise(
      Effect.flip(
        Testing.emit(target, {}, [
          { id: "cart.items_one", locales: { en: "One item" } },
          ...messages,
        ]),
      ),
    );
    expect(error._tag).toBe("TargetError");
  });
});
