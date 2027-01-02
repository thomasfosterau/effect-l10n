import { assert, describe, it } from "@effect/vitest";
import * as Testing from "@thomasfosterau/effect-l10n/compiler/Testing";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { ComposeOptions, composeTarget } from "./ComposeTarget";
import { escapeComposeResource, tableLocales } from "./internal/composeResources";

const kotlin = { package: "com.example.l10n", resources: "com.example.resources" };

const emit = (
  sources: ReadonlyArray<Testing.Source>,
  options: typeof ComposeOptions.Encoded = { kotlin },
  settings?: Testing.Settings,
) => Testing.emit(composeTarget, options, sources, settings);

const findings = (source: string, locale = "en") =>
  Effect.gen(function* () {
    const lowered = yield* Testing.project(composeTarget, [
      { id: "m", locales: { [locale]: source } },
    ]);
    const options = yield* Schema.decodeEffect(ComposeOptions)({ kotlin });

    return Array.flatMap(lowered.messages, (message) =>
      Array.map(composeTarget.check?.(message, options) ?? [], ({ feature }) => feature),
    );
  });

const plural = ".input {$n :integer} .match $n one {{{$n} item, 50%}} * {{{$n} items, 50%}}";

/** All of a message's files as one text. */
const outputOf = (source: string) =>
  Effect.map(emit([{ id: "m", locales: { en: source } }]), (files) =>
    Array.join(Record.values(files), "\n"),
  );

/** Why messages with these IDs can't be emitted. */
const details = (ids: ReadonlyArray<string>) =>
  Effect.map(
    Effect.flip(emit(Array.map(ids, (id) => ({ id, locales: { en: plural } })))),
    (error) => ("details" in error ? error.details : error._tag),
  );

/** Undoes what Compose's Gradle plugin undoes, after its XML parser. */
const readText = (xml: string): string =>
  xml
    .replaceAll(/&(lt|gt|amp);/g, (_, name: string) =>
      name === "lt" ? "<" : name === "gt" ? ">" : "&",
    )
    .replaceAll(/\\(?:u([0-9A-F]{4})|([nt\\]))/g, (_, hex: string = "", character: string) =>
      hex !== ""
        ? globalThis.String.fromCharCode(Number.parseInt(hex, 16))
        : character === "n"
          ? "\n"
          : character === "t"
            ? "\t"
            : "\\",
    );

describe("ComposeTarget", () => {
  it.prop("writes text that Compose reads back as itself", [Schema.String], ([each]) => {
    assert.strictEqual(readText(escapeComposeResource(each)), each);
  });

  it.effect("makes each plural category a string, or a plurals without accessors", () =>
    Effect.gen(function* () {
      const sources = [{ id: "items", locales: { en: plural } }];
      const files = yield* emit(sources);
      assert.deepStrictEqual(Array.sort(Record.keys(files), String.Order), [
        "composeResources/values/strings.xml",
        "kotlin/com/example/l10n/L10n.kt",
        "kotlin/com/example/l10n/L10nFormats.kt",
        "kotlin/com/example/l10n/L10nMessages.kt",
        "kotlin/com/example/l10n/L10nSupport.kt",
      ]);
      const table = files["composeResources/values/strings.xml"];
      assert.include(table, '<string name="items__n_one">%1$s item, 50%%</string>');
      assert.include(table, '<string name="l10n_localization">en</string>');

      const plain = yield* emit(sources, { kotlin: false });
      assert.deepStrictEqual(Record.keys(plain), ["composeResources/values/strings.xml"]);
      assert.include(
        plain["composeResources/values/strings.xml"],
        '<item quantity="one">%1$s item, 50%</item>',
      );
    }),
  );

  it("gives a locale a table for each way a device may name it", () => {
    assert.deepStrictEqual(tableLocales("en", ["en", "he", "pt-BR", "es-419", "sr-Latn"]), {
      "b+es+419": "es-419",
      "b+sr+Latn": "sr-Latn",
      he: "he",
      iw: "he",
      "pt-rBR": "pt-BR",
    });
    // A locale of the project's own comes before another's.
    assert.deepStrictEqual(tableLocales("en", ["en", "zh-Hans", "zh-Hant", "zh-HK"]), {
      zh: "zh-Hans",
      "b+zh+Hans": "zh-Hans",
      "zh-rTW": "zh-Hant",
      "zh-rMO": "zh-Hant",
      "b+zh+Hant": "zh-Hant",
      "zh-rHK": "zh-HK",
    });
    // A device in another English has to find the source's, not Australia's.
    assert.deepStrictEqual(tableLocales("en", ["en", "en-AU"]), { en: "en", "en-rAU": "en-AU" });
  });

  it.effect("needs kotlinx-datetime only for dates", () =>
    Effect.gen(function* () {
      assert.notInclude(yield* outputOf("{$n :number}"), "kotlinx.datetime");
      assert.include(yield* outputOf("{$at :date}"), "kotlinx.datetime");
    }),
  );

  it.effect("fails when two messages need one name", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* details(["l10n_localization", "l10n.localization"]),
        "message l10n_localization and message l10n.localization both need the resource name l10n_localization__n_one",
      );
      assert.strictEqual(
        yield* details(["user.firstName", "user.first_name"]),
        "messages user.firstName and user.first_name both become L10n.User.firstName",
      );
    }),
  );

  it.effect("fails when two messages need one function behind their accessors", () =>
    Effect.gen(function* () {
      // Their resources are named after different keys.
      const error = yield* Effect.flip(
        emit([
          { id: "a.b", locales: { en: plural } },
          { id: "a_b", locales: { en: plural.replaceAll("$n", "$count") } },
        ]),
      );
      assert.deepInclude(error, {
        _tag: "TargetError",
        details: "messages a.b and a_b both become L10nMessages.a_b",
      });
    }),
  );

  it.effect("says what an app can call a message", () =>
    Effect.gen(function* () {
      const options = yield* Schema.decodeEffect(ComposeOptions)({ kotlin, prefix: "app_" });
      assert.deepStrictEqual(composeTarget.accessors?.("basket.items", options), [
        "string.app_basket_items",
        "plurals.app_basket_items",
        "Basket.items",
      ]);
    }),
  );

  it.effect("reports what isn't known when the code is generated", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* findings("{$n :currency currency=$code}"), [
        ":currency option currency set by a variable",
      ]);
      assert.deepStrictEqual(yield* findings("{$at :time timeZoneStyle=short}"), [
        ":time option timeZoneStyle",
      ]);
      assert.deepStrictEqual(yield* findings("{$at :date calendar=hebrew}"), [
        ":date calendar hebrew",
      ]);
      assert.deepStrictEqual(yield* findings("{$at :date}", "fa"), [
        ":date in this language's own calendar, without calendar=gregory",
      ]);
      const ordinary = [
        ["{$at :date calendar=gregory}", "fa"],
        ["{$at :date calendar=buddhist} {$at :time timeZone=$zone}", "en"],
        ["{$n :number roundingMode=halfCeil} {$n :unit unit=petabyte-per-second}", "en"],
      ] as const;
      assert.deepStrictEqual(
        Array.flatten(
          yield* Effect.forEach(ordinary, ([text, locale]) => findings(text, locale), {
            concurrency: 1,
          }),
        ),
        [],
      );
    }),
  );
});
