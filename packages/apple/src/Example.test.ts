// Generates `examples/ios`: its String Catalog and legacy tables with their
// accessors, and the XCTest expectations the macOS job checks them against,
// formatted by the reference formatter. `vp test run -u` rewrites them.
import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { assert, describe, it } from "@effect/vitest";
import * as Lowering from "@thomasfosterau/effect-l10n/compiler/Lowering";
import * as Testing from "@thomasfosterau/effect-l10n/compiler/Testing";
import {
  coerceAll,
  type Input,
  type Inputs,
  paramType,
} from "@thomasfosterau/effect-l10n/compiler/internal/native";
import { formatToString } from "@thomasfosterau/effect-l10n/messageformat/Formatter";
import { parse } from "@thomasfosterau/effect-l10n/messageformat/Parser";
import { expectGoldenTree } from "@thomasfosterau/effect-l10n-testing";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { Options, target } from "./AppleTarget";
import { project } from "./__fixtures__/harness";
import { Catalog, simulate } from "./__fixtures__/simulator";
import { swiftIdentifier, swiftString, swiftTypes } from "./internal/swift";

const example = new URL("../../../examples/ios/", import.meta.url).pathname;

const Messages = Schema.fromJsonString(
  Schema.Struct({
    sourceLocale: Schema.String,
    messages: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        description: Schema.optionalKey(Schema.String),
        locales: Schema.Record(Schema.String, Schema.String),
      }),
    ),
  }),
);

const when = DateTime.toDateUtc(DateTime.makeUnsafe("2026-03-14T12:00:00Z"));

/** Every list and relative time has the same cases, whatever its options. */
const names = Array.map(
  [["Ana"], ["Ana", "Ben"], ["Ana", "Ben", "Cy", "Dee"], ["سارة", "Ana", "نور"], ["12", "نور"]],
  (each) => ({
    names: each,
  }),
);
const spans = Array.map([-1234, -3, -2, -1, 0, 1, 1.5, 2, 5, 11, 21], (count) => ({ n: count }));

/** The parameters each message is checked with. */
const cases: Record.ReadonlyRecord<string, ReadonlyArray<Inputs>> = {
  greeting: [{ name: "Ana" }, { name: "سارة" }],
  "basket.items": Array.map([0, 1, 2, 3, 5, 11, 22, 100, 1234], (count) => ({ count })),
  "basket.total": [{ amount: 1234.5, when }],
  // Only in English, whose plurals and dates it has in every language.
  "basket.added": Array.map([0, 1, 2, 21], (count) => ({ count, when })),
  "party.invite": Array.flatMap(["female", "male", "other"], (gender) =>
    Array.map([1, 2, 5, 22], (guests) => ({ host: "Sam", gender, guests })),
  ),
  "download.progress": [{ done: 0.25 }],
  // 1.49% shows and selects as 1, 1.5% as 2; 100.5% is 100.49999999999999 before rounding.
  "photos.saved": Array.map([0, 0.01, 0.0149, 0.015, 0.02, 0.05, 0.07, 0.22, 1, 1.005], (part) => ({
    part,
  })),
  "launch.time": [{}],
  "race.place": Array.map([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111], (place) => ({ place })),
  "guests.coming": names,
  "guests.either": names,
  "guests.short": names,
  "guests.narrow": names,
  "reminder.due": spans,
  "reminder.weeks": spans,
  "reminder.quarter": spans,
  "trip.distance": Array.map([0, 0.5, 1, 1.04, 1.5, 2, 5.25, 21], (km) => ({ km })),
};

const locales = ["en", "de", "ar", "pl", "ja", "en-AU"];

const swiftLiteral = (value: Input): string =>
  value instanceof Date
    ? `Date(timeIntervalSince1970: ${value.getTime() / 1000})`
    : Predicate.isNumber(value)
      ? String(value)
      : Array.isArray(value)
        ? `[${Array.join(
            Array.map(value, (each) => swiftString(String(each))),
            ", ",
          )}]`
        : swiftString(String(value));

const platform = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);

describe("the iOS example", () => {
  it.layer(Layer.mergeAll(platform, Testing.reference))((scoped) => {
    scoped.effect(
      "is generated, and its expectations are what its resources give",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const { messages } = yield* Schema.decodeEffect(Messages)(
            yield* fs.readFileString(path.join(example, "messages.json")),
          );
          const sources = Array.map(messages, (message): Testing.Source => message);
          const lowered = yield* project(sources, { variants: { "en-AU": "en" } });
          const emit = (options: typeof Options.Encoded) =>
            Effect.flatMap(Schema.decodeEffect(Options)(options), (decoded) =>
              target.emit(lowered, decoded),
            );
          const catalog = yield* emit({ swift: { bundle: "module" } });
          const legacy = yield* emit({
            formats: ["strings"],
            swift: { name: "LegacyL10n", bundle: "module" },
          });
          const deferred = yield* emit({
            swift: { name: "DeferredL10n", bundle: "module", resource: true },
          });
          const decoded = yield* Schema.decodeEffect(Catalog)(
            catalog["Localizable.xcstrings"] ?? "",
          );
          const deferredCatalog = yield* Schema.decodeEffect(Catalog)(
            deferred["Localizable.xcstrings"] ?? "",
          );

          const expectations = yield* Effect.forEach(
            Array.zip(sources, lowered.messages),
            ([source, message]) =>
              Effect.forEach(
                Array.cartesian(locales, cases[source.id] ?? []),
                ([locale, params]) =>
                  Effect.gen(function* () {
                    const coerced = coerceAll(message, params);
                    const inherited = locale === "en-AU" ? ["en"] : [];
                    const own = yield* Effect.fromOption(Record.get(message.locales, locale));
                    const parsed = yield* parse(source.locales[own.from] ?? "");
                    const expected = (yield* formatToString(parsed, {
                      locale: Lowering.formatLocale(own),
                      params: coerced,
                    })).value;
                    const simulated = yield* simulate(
                      decoded,
                      message,
                      locale,
                      coerced,
                      {
                        bidiIsolation: "default",
                        markup: "strip",
                      },
                      { ancestors: inherited },
                    );
                    assert.strictEqual(simulated, expected, `${source.id} in ${locale}`);
                    // A resource made here and shown here, or in another locale.
                    const other = locale === "ja" ? "en" : "ja";
                    // Apple writes Arabic's full dates with a comma that Node's CLDR doesn't have.
                    const elsewhere =
                      locale === "ar" && source.id === "basket.total" ? [] : [other];
                    const shown = yield* Effect.forEach(
                      [locale, ...elsewhere],
                      (shownIn) =>
                        Effect.map(
                          simulate(
                            deferredCatalog,
                            message,
                            locale,
                            coerced,
                            { bidiIsolation: "default", markup: "strip" },
                            { shownIn },
                          ),
                          (simulatedText) => ({ shownIn, text: simulatedText }),
                        ),
                      { concurrency: 1 },
                    );

                    assert.strictEqual(
                      shown[0]?.text,
                      expected,
                      `${source.id} resource in ${locale}`,
                    );
                    const segments = source.id.split(".");
                    const call = `${Array.join(
                      [
                        ...Array.map(Array.dropRight(segments, 1), (text) =>
                          swiftIdentifier(text, true),
                        ),
                        swiftIdentifier(segments.at(-1) ?? source.id),
                      ],
                      ".",
                    )}(${Array.join(
                      Array.map(
                        message.params,
                        (param) =>
                          `${swiftIdentifier(param.name)}: ${Option.match(Record.get(coerced, param.name), { onNone: () => "", onSome: swiftLiteral })}`,
                      ),
                      ", ",
                    )})`;
                    return { locale, id: source.id, call, expected, shown };
                  }),
                { concurrency: 1 },
              ),
            { concurrency: 1 },
          );
          const all = Array.flatten(expectations);
          const list = (l10n: string) =>
            Array.join(
              Array.map(
                all,
                (entry) =>
                  `    Expectation(locale: ${swiftString(entry.locale)}, message: ${swiftString(entry.id)}, expected: ${swiftString(entry.expected)}) { ${l10n}.withLocalization(${swiftString(entry.locale)}) { ${l10n}.${entry.call} } },`,
              ),
              "\n",
            );
          const resources = Array.join(
            Array.flatMap(all, (entry) =>
              Array.map(
                entry.shown,
                ({ shownIn, text }) =>
                  `    ResourceExpectation(locale: ${swiftString(entry.locale)}, shownIn: ${swiftString(shownIn)}, message: ${swiftString(entry.id)}, expected: ${swiftString(text)}) { DeferredL10n.withLocalization(${swiftString(entry.locale)}) { DeferredL10nResources.${entry.call} } },`,
              ),
            ),
            "\n",
          );
          const swift = `// Generated by the Apple target's tests from the reference formatter. Do not edit.
import DeferredMessages
import Foundation
import LegacyMessages
import Messages

struct Expectation: Sendable {
  let locale: String
  let message: String
  let expected: String
  let actual: @Sendable () -> String
}

/// A resource made in one locale and shown in the same one or another.
struct ResourceExpectation: Sendable {
  let locale: String
  let shownIn: String
  let message: String
  let expected: String
  let actual: @Sendable () -> LocalizedStringResource
}

enum Expectations {
  static let catalog: [Expectation] = [
${list("L10n")}
  ]

  static let legacy: [Expectation] = [
${list("LegacyL10n")}
  ]

  static let deferred: [Expectation] = [
${list("DeferredL10n")}
  ]

  static let resources: [ResourceExpectation] = [
${resources}
  ]
}
`;
          // Every parameter is typed as its accessor takes it.
          assert.deepStrictEqual(
            Array.map(lowered.messages, (message) =>
              Array.map(message.params, (param) => [param.name, swiftTypes[paramType(param)]]),
            ),
            [
              [["name", "String"]],
              [["count", "Int"]],
              [
                ["amount", "Double"],
                ["when", "Date"],
              ],
              [
                ["count", "Int"],
                ["when", "Date"],
              ],
              [
                ["gender", "String"],
                ["guests", "Int"],
                ["host", "String"],
              ],
              [["done", "Double"]],
              [["part", "Double"]],
              [],
              [["place", "Int"]],
              [["km", "Double"]],
              [["names", "[String]"]],
              [["names", "[String]"]],
              [["names", "[String]"]],
              [["names", "[String]"]],
              [["n", "Double"]],
              [["n", "Double"]],
              [["n", "Double"]],
            ],
          );
          assert.isTrue(Option.isSome(Array.head(all)));
          yield* expectGoldenTree(catalog, path.join(example, "Sources", "Messages"));
          yield* expectGoldenTree(legacy, path.join(example, "Sources", "LegacyMessages"));
          yield* expectGoldenTree(deferred, path.join(example, "Sources", "DeferredMessages"));
          yield* expectGoldenTree(
            { "Expectations.swift": swift },
            path.join(example, "Tests", "MessagesTests", "Generated"),
          );
        }),
      // Three catalogs, each simulated in two locales: about 5 seconds on a CI runner.
      30_000,
    );
  });
});
