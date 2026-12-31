import { assert, describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { expectTypeOf } from "vite-plus/test";
import {
  ConfigError,
  decode,
  defineConfig,
  defineTarget,
  type Input,
  type LocaleOf,
  ProjectConfig,
} from "./Config";
import type { Code, Reason } from "./Diagnostic";

const web = defineTarget("web", Schema.Struct({ outDir: Schema.String }));

const config = defineConfig({
  sourceLocale: "en",
  locales: ["en", "de", "fr-CA"],
  fallbacks: { "fr-CA": ["en"] },
  catalogs: ["src/**/*.messages.ts"],
  targets: [web({ outDir: "src/generated" })],
});

describe("defineConfig", () => {
  it("types locales as a literal union", () => {
    expectTypeOf<LocaleOf<typeof config>>().toEqualTypeOf<"en" | "de" | "fr-CA">();
    expectTypeOf<{
      readonly sourceLocale: "fr";
      readonly locales: ReadonlyArray<"en">;
      readonly catalogs: readonly ["x"];
    }>().not.toExtend<Input<"en">>();
    expectTypeOf<{
      readonly sourceLocale: "en";
      readonly locales: ReadonlyArray<"en">;
      readonly fallbacks: { readonly en: ReadonlyArray<"de-CH"> };
      readonly catalogs: readonly ["x"];
    }>().not.toExtend<Input<"en">>();
  });

  it("types variants and fallbacks by locales and layers", () => {
    const regional = defineConfig({
      sourceLocale: "en",
      locales: ["en", "en-AU"],
      layers: ["en-001"],
      variants: { "en-AU": "en-001" },
      catalogs: ["x"],
    });
    expectTypeOf<LocaleOf<typeof regional>>().toEqualTypeOf<"en" | "en-AU">();
    expectTypeOf<{
      readonly sourceLocale: "en";
      readonly locales: ReadonlyArray<"en" | "en-AU">;
      readonly variants: { readonly "en-AU": "en-001" };
      readonly catalogs: readonly ["x"];
    }>().not.toExtend<Input<"en" | "en-AU">>();
  });

  it("types severities by code", () => {
    expectTypeOf<Code>().toEqualTypeOf<Reason["code"]>();
    expectTypeOf<{
      readonly sourceLocale: "en";
      readonly locales: ReadonlyArray<"en">;
      readonly catalogs: readonly ["x"];
      readonly severities: { readonly "missing-translations": "error" };
    }>().not.toExtend<Input<"en">>();
  });

  it("types target options by the target's schema", () => {
    expectTypeOf(web).parameter(0).toEqualTypeOf<{ readonly outDir: string }>();
  });
});

describe("decode", () => {
  it.effect("canonicalises locales and fills defaults", () =>
    Effect.gen(function* () {
      const decoded = yield* decode({
        sourceLocale: "EN",
        locales: ["EN", "de-ch"],
        catalogs: ["a"],
      });
      assert.deepStrictEqual<ReadonlyArray<string>>(decoded.locales, ["en", "de-CH"]);
      assert.deepStrictEqual(decoded.translations, {
        format: "json",
        dir: "translations",
        modules: false,
      });
      assert.deepStrictEqual(
        [decoded.fallbacks, decoded.targets, decoded.severities],
        [{}, [], {}],
      );
      const custom = yield* decode({
        sourceLocale: "en",
        locales: ["en"],
        catalogs: ["a"],
        translations: { format: "json", dir: "custom" },
      });
      assert.deepStrictEqual(custom.translations, {
        format: "json",
        dir: "custom",
        modules: false,
      });
    }),
  );

  it.effect("reports problems with their path", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        decode({ sourceLocale: "en", locales: ["en", "de_CH"], catalogs: [] }),
      );
      assert.instanceOf(error, ConfigError);
      assert.include(error.details, "locales");
      assert.include(error.details, "catalogs");
    }),
  );

  it.effect("checks sourceLocale and fallbacks against locales", () =>
    Effect.gen(function* () {
      const source = yield* Effect.flip(
        decode({ sourceLocale: "fr", locales: ["en"], catalogs: ["a"] }),
      );
      assert.include(source.details, "sourceLocale fr");
      const fallbacks = yield* Effect.flip(
        decode({ sourceLocale: "en", locales: ["en"], fallbacks: { de: ["en"] }, catalogs: ["a"] }),
      );
      assert.include(fallbacks.details, "fallbacks has de");
    }),
  );

  it.effect("checks layers and variants", () =>
    Effect.gen(function* () {
      const base = { sourceLocale: "en", locales: ["en", "en-AU", "en-GB"], catalogs: ["a"] };
      const decoded = yield* decode({
        ...base,
        layers: ["EN-001"],
        variants: { "en-AU": "en-001", "en-GB": "en-001" },
      });
      assert.deepStrictEqual<ReadonlyArray<string>>(decoded.layers, ["en-001"]);
      const problems = yield* Effect.forEach(
        [
          { layers: ["en-AU"] },
          { variants: { en: "en-AU" } },
          { variants: { "en-NZ": "en" } },
          { variants: { "en-AU": "en-001" } },
          { variants: { "en-AU": "en" }, fallbacks: { "en-AU": ["en"] } },
          { variants: { "en-AU": "en-GB", "en-GB": "en-AU" } },
        ],
        (extra) => Effect.flip(decode({ ...base, ...extra })),
        { concurrency: 1 },
      );
      assert.deepStrictEqual(
        Array.map(
          problems,
          (problem) =>
            problem.details.match(/(layers has|variants has|variants gives|both|cycle)/)?.[0],
        ),
        ["layers has", "variants has", "variants has", "variants gives", "both", "cycle"],
      );
    }),
  );

  it.effect("rejects a pseudo-locale that is also a locale or a layer", () =>
    Effect.gen(function* () {
      const base = { sourceLocale: "en", catalogs: ["a"], pseudoLocales: ["en-XA"] } as const;
      assert.deepStrictEqual((yield* decode({ ...base, locales: ["en"] })).pseudoLocales, [
        "en-XA",
      ]);
      const errors = yield* Effect.all(
        [
          Effect.flip(decode({ ...base, locales: ["en", "en-XA"] })),
          Effect.flip(decode({ ...base, locales: ["en"], layers: ["en-XA"] })),
        ],
        { concurrency: 1 },
      );
      assert.isTrue(
        Array.every(errors, (error) => error.details.includes("pseudoLocales has en-XA")),
      );
    }),
  );

  it.effect("checks instructions against locales", () =>
    Effect.gen(function* () {
      const base = { sourceLocale: "en", locales: ["en", "de"], catalogs: ["a"] };
      const instructions = { all: "Be brief.", locales: { de: "Use Sie." } };
      assert.deepStrictEqual((yield* decode({ ...base, instructions })).instructions, instructions);
      const error = yield* Effect.flip(
        decode({ ...base, instructions: { locales: { fr: "Use vous." } } }),
      );
      assert.include(error.details, "instructions.locales has fr");
    }),
  );

  it.effect("takes a time zone by its IANA name", () =>
    Effect.gen(function* () {
      const base = { sourceLocale: "en", locales: ["en"], catalogs: ["a"] };
      const timeZone = "Australia/Melbourne";
      assert.strictEqual((yield* decode({ ...base, timeZone })).timeZone, timeZone);
      const errors = yield* Effect.forEach(
        ["Not/A_Zone", "+10:00", ""],
        (zone) => Effect.flip(decode({ ...base, timeZone: zone })),
        { concurrency: 1 },
      );
      assert.isTrue(Array.every(errors, (error) => error.details.includes("time zone name")));
    }),
  );

  it.effect("rejects an unknown code in severities", () =>
    Effect.gen(function* () {
      const base = { sourceLocale: "en", locales: ["en"], catalogs: ["a"] };
      const decoded = yield* decode({ ...base, severities: { "missing-translation": "warning" } });
      assert.deepStrictEqual(decoded.severities, { "missing-translation": "warning" });
      const error = yield* Effect.flip(
        decode({ ...base, severities: { "missing-translations": "warning" } }),
      );
      assert.include(error.details, "severities has missing-translations");
    }),
  );

  it.effect("decodes each target's options with its schema", () =>
    Effect.gen(function* () {
      const bad = {
        target: "web",
        options: { outDir: 1 },
        schema: Schema.Struct({ outDir: Schema.String }),
      };
      const error = yield* Effect.flip(
        decode({ sourceLocale: "en", locales: ["en"], catalogs: ["a"], targets: [bad] }),
      );
      assert.include(error.details, "targets[0] (web).options");
      assert.include(error.details, "outDir");
    }),
  );
});

describe("ProjectConfig", () => {
  it.layer(ProjectConfig.layerTest(config))((scoped) => {
    scoped.effect("provides the decoded config", () =>
      Effect.gen(function* () {
        const project = yield* ProjectConfig;
        assert.strictEqual(project.sourceLocale, "en");
        assert.strictEqual(project.targets[0]?.target, "web");
      }),
    );
  });
});
