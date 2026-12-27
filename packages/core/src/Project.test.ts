import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { memoryLayer } from "@thomasfosterau/effect-l10n-testing";
import { assert, describe, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { ProjectConfig } from "./Config";
import * as Message from "./Message";
import { ModuleLoader, ModuleLoadError } from "./ModuleLoader";
import { load } from "./Project";
import { validate } from "./Translation";

const root = new URL("__fixtures__/web/", import.meta.url).pathname;

const platform = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);
const loader = ModuleLoader.layer.pipe(Layer.provide(platform));
const project = Layer.mergeAll(
  ProjectConfig.layer(`${root}effect-l10n.config.ts`).pipe(Layer.provide(loader)),
  loader,
  platform,
);

describe("load", () => {
  it.layer(project)((scoped) => {
    scoped.effect("loads the example project", (context) =>
      Effect.gen(function* () {
        const loaded = yield* load(root);
        context
          .expect({
            locales: loaded.locales,
            fallbacks: loaded.fallbacks,
            messages: Arr.map(loaded.messages, (m) => ({
              id: m.id,
              file: m.file,
              parsed: m.model !== undefined,
              description: m.message.description,
            })),
            translations: Arr.map(loaded.translations, (t) => [t.locale, t.messageId, t.state]),
            diagnostics: Arr.map(loaded.diagnostics, (d) => ({
              code: d.code,
              severity: d.severity,
              file: d.file,
              messageId: d.messageId,
              locale: d.locale,
            })),
          })
          .toMatchSnapshot();
      }),
    );

    scoped.effect("points parse errors at the message's span", () =>
      Effect.gen(function* () {
        const loaded = yield* load(root);
        const broken = Arr.findFirst(loaded.diagnostics, (d) => d.messageId === "checkout.broken");
        assert.isTrue(Option.isSome(broken) && "span" in broken.value.reason);
      }),
    );
  });

  it.layer(
    Layer.mergeAll(
      ProjectConfig.layerTest({
        sourceLocale: "en",
        locales: ["en", "de", "pl"],
        pseudoLocales: ["en-XA", "ar-XB"],
        catalogs: ["src/l10n/**/*.messages.ts"],
        translations: { format: "json", dir: "translations", modules: true },
      }),
      loader,
      platform,
    ),
  )((scoped) => {
    scoped.effect("serves pseudo-locales whose translations are valid", () =>
      Effect.gen(function* () {
        const loaded = yield* load(root);
        assert.strictEqual(Arr.join(loaded.locales, " "), "en de pl en-XA ar-XB");
        assert.strictEqual(Arr.join(loaded.fallbacks["ar-XB"] ?? [], " "), "ar-XB en");
        const translatable = Arr.filter(
          loaded.messages,
          (m) => m.model !== undefined && m.message.doNotTranslate !== true,
        );
        const findings = Arr.map(["en-XA", "ar-XB"], (locale) => {
          const pseudo = Arr.filter(loaded.translations, (t) => t.locale === locale);
          assert.deepStrictEqual(
            Arr.map(pseudo, (t) => t.messageId),
            Arr.map(translatable, (m) => m.id),
          );
          return Arr.flatMap(Arr.zip(translatable, pseudo), ([source, translation]) =>
            source.model === undefined
              ? []
              : validate(
                  {
                    id: source.id,
                    source: source.message.source,
                    message: source.model,
                    doNotTranslate: false,
                  },
                  translation,
                ),
          );
        });
        assert.isFalse(Arr.some(Arr.flatten(findings), (d) => d.severity === "error"));
        assert.isFalse(Arr.some(loaded.diagnostics, (d) => d.locale === "en-XA"));
      }),
    );
  });

  const requiresReview = "/requires-review/";
  it.layer(
    Layer.mergeAll(
      ProjectConfig.layerTest({
        sourceLocale: "en",
        locales: ["en", "de"],
        catalogs: ["src/*.messages.ts"],
        requiresReview: true,
      }),
      Layer.succeed(ModuleLoader, {
        load: () =>
          Effect.succeed({
            terms: Message.make("Terms"),
            slogan: Message.make("Hi", { requiresReview: false }),
          }),
      }),
      memoryLayer({
        [`${requiresReview}src/app.messages.ts`]: "",
        [`${requiresReview}translations/de.json`]:
          '{ "locale": "de", "messages": { "terms": "AGB", "slogan": "Hallo" } }',
      }),
      Path.layer,
    ),
  )((scoped) => {
    scoped.effect("requires review of a bare string, unless its message opts out", () =>
      Effect.gen(function* () {
        const { diagnostics } = yield* load(requiresReview);
        assert.deepStrictEqual(
          Arr.map(diagnostics, (d) => [d.code, d.severity, d.file, d.messageId]),
          [["unreviewed-translation", "error", "translations/de.json", "terms"]],
        );
      }),
    );
  });

  const strays = new URL("__fixtures__/translations/", import.meta.url).pathname;
  it.layer(
    Layer.mergeAll(
      ProjectConfig.layer(`${strays}effect-l10n.config.ts`).pipe(Layer.provide(loader)),
      loader,
      platform,
    ),
  )((scoped) => {
    scoped.effect("reports translations the build leaves unused, and names the right file", () =>
      Effect.gen(function* () {
        const { diagnostics } = yield* load(strays);
        assert.deepStrictEqual(
          Arr.map(diagnostics, (d) => [d.code, d.severity, d.file, d.locale, d.messageId]),
          [
            ["unknown-locale", "error", "translations/swiss.json", "de-CH", undefined],
            ["duplicate-translation", "warning", "translations/de.json", "de", "greeting"],
            // About the translation in use, so it names that one's file.
            ["missing-variable", "warning", "translations/app/de.json", "de", "greeting"],
          ],
        );
        assert.deepStrictEqual(
          Arr.map(Arr.take(diagnostics, 2), (d) => d.reason.message),
          [
            "The config doesn't list this locale; it lists en, de, de-x-informal",
            "Already translated in translations/app/de.json, which is used instead",
          ],
        );
      }),
    );
  });

  it.layer(loader)((scoped) => {
    scoped.effect("fails with the file for a module that doesn't load", () =>
      Effect.gen(function* () {
        const module = yield* ModuleLoader;
        const error = yield* Effect.flip(module.load(`${root}missing.ts`));
        assert.instanceOf(error, ModuleLoadError);
        assert.include(error.file, "missing.ts");
      }),
    );
  });
});
