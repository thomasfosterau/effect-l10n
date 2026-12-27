import { assert, describe, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import * as Schema from "effect/Schema";
import * as Plan from "./Plan";
import type { Target } from "./Target";
import * as Testing from "./Testing";

const Options = Schema.Struct({ greeting: Schema.String });

/** A target that writes each message's first pattern, and has no accessors. */
const target: Target<typeof Options> = {
  name: "plain",
  options: Options,
  capabilities: {
    selectors: "none",
    hasExactKeys: false,
    functions: ["string"],
    markup: "strip",
    hasAccessors: false,
  },
  check: (message) =>
    message.id === "checked" ? [{ locale: "en", feature: "the ID checked" }] : [],
  emit: (project, options) =>
    Effect.succeed(
      R.fromEntries(
        Arr.map(project.messages, (m) => [
          m.id,
          `${options.greeting}${Arr.length(Arr.flatMap(R.values(m.locales), (l) => Plan.leaves(l.plan)))}`,
        ]),
      ),
    ),
};

const of = (id: string, text: string): Testing.Case => ({
  source: { id, locales: { en: text, de: text } },
  locale: "en",
  params: { name: "Ana" },
});

/** A suite file: a valid message, one with a function of the suite's own, and one that doesn't parse. */
const suite = (locale: string) =>
  `{"scenario":"x","defaultTestProperties":{"locale":"${locale}"},"tests":[
    {"src":"{$x}","params":[{"name":"x","value":1}],"exp":"1"},
    {"src":"{$x :test:select}"},
    {"src":"{","expErrors":[{"type":"syntax-error"}]}]}`;

describe("compare", () => {
  it.layer(Testing.reference)((scoped) => {
    scoped.effect("reports what differs, and skips what the target says it can't express", () =>
      Effect.gen(function* () {
        const wrong = of("wrong", "Hello, {$name}!");
        const cases = [
          of("right", "Hi"),
          wrong,
          of("checked", "Hi"),
          of("lowered", "{$name :integer}"),
        ];
        const report = yield* Testing.compare(
          {
            target,
            options: { greeting: "Hi" },
            bidiIsolation: "none",
            load: ({ files, options }) =>
              Effect.succeed((id) =>
                Effect.succeed(files[id] === undefined ? "" : options.greeting),
              ),
          },
          cases,
        );
        assert.deepStrictEqual(report, {
          compared: 2,
          skipped: 2,
          mismatches: [
            {
              source: "Hello, {$name}!",
              locale: "en",
              params: wrong.params,
              expected: "Hello, Ana!",
              actual: "Hi",
            },
          ],
        });
      }),
    );

    scoped.effect("formats with the parameters the harness gives, and skips a case without", () =>
      Effect.gen(function* () {
        const report = yield* Testing.compare(
          {
            target,
            options: { greeting: "" },
            bidiIsolation: "none",
            params: (message) =>
              message.id === "none" ? Option.none() : Option.some({ name: "Bo" }),
            load: () =>
              Effect.succeed((_id, _locale, params) => Effect.succeed(String(params["name"]))),
          },
          [of("some", "{$name}"), of("none", "{$name}")],
        );
        assert.deepStrictEqual(report, { compared: 1, skipped: 1, mismatches: [] });
      }),
    );
  });
});

describe("project", () => {
  it.effect("gives a regional variant its parent's text, and doesn't serve a layer", () =>
    Effect.gen(function* () {
      const project = yield* Testing.project(
        target,
        [{ id: "m", locales: { en: "en", "en-001": "world" } }],
        { variants: { "en-AU": "en-001" }, layers: ["en-001"], timeZone: "UTC" },
      );
      assert.strictEqual(Arr.join(project.locales, " "), "en en-AU");
      assert.strictEqual(project.timeZone, "UTC");
      assert.strictEqual(project.messages[0]?.locales["en-AU"]?.from, "en-001");
    }),
  );
});

describe("fallbacks", () => {
  it.effect("give a locale the source text, as the compiler does", () =>
    Effect.gen(function* () {
      const { messages } = yield* Testing.project(target, [
        { id: "translated", locales: { en: "Hi", de: "Hallo" } },
        { id: "missing", locales: { en: "Hi" } },
        { id: "fixed", locales: { en: "Hi", de: "Hallo" }, doNotTranslate: true },
      ]);
      assert.deepStrictEqual(
        Arr.map(messages, (m) => String(m.locales["de"]?.from)),
        ["de", "en", "en"],
      );
    }),
  );
});

describe("conformance", () => {
  it.effect("reads the valid messages, with the file's defaults and their own IDs", () =>
    Effect.gen(function* () {
      const cases = yield* Testing.conformance([suite("fr"), suite("de")]);
      assert.deepStrictEqual(
        Arr.map(cases, (c) => [c.source.id, c.locale, c.source.locales, c.params]),
        [
          ["conformance0", "fr", { fr: "{$x}" }, { x: 1 }],
          ["conformance1", "de", { de: "{$x}" }, { x: 1 }],
        ],
      );
    }),
  );
});
