import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { memoryLayer } from "@thomasfosterau/effect-l10n-testing";
import { assert, describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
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
            messages: Array.map(loaded.messages, (message) => ({
              id: message.id,
              file: message.file,
              parsed: message.model !== undefined,
              description: message.message.description,
            })),
            translations: Array.map(loaded.translations, (translation) => [
              translation.locale,
              translation.messageId,
              translation.state,
            ]),
            diagnostics: Array.map(loaded.diagnostics, (diagnostic) => ({
              code: diagnostic.code,
              severity: diagnostic.severity,
              file: diagnostic.file,
              messageId: diagnostic.messageId,
              locale: diagnostic.locale,
            })),
          })
          .toMatchSnapshot();
      }),
    );

    scoped.effect("points parse errors at the message's span", () =>
      Effect.gen(function* () {
        const loaded = yield* load(root);
        const broken = Array.findFirst(
          loaded.diagnostics,
          (diagnostic) => diagnostic.messageId === "checkout.broken",
        );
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
        assert.strictEqual(Array.join(loaded.locales, " "), "en de pl en-XA ar-XB");
        assert.strictEqual(Array.join(loaded.fallbacks["ar-XB"] ?? [], " "), "ar-XB en");
        const translatable = Array.filter(
          loaded.messages,
          (message) => message.model !== undefined && message.message.doNotTranslate !== true,
        );
        const findings = Array.map(["en-XA", "ar-XB"], (locale) => {
          const pseudo = Array.filter(
            loaded.translations,
            (translation) => translation.locale === locale,
          );
          assert.deepStrictEqual(
            Array.map(pseudo, (translation) => translation.messageId),
            Array.map(translatable, (projectMessage) => projectMessage.id),
          );
          return Array.flatMap(Array.zip(translatable, pseudo), ([source, translation]) =>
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
        assert.isFalse(
          Array.some(Array.flatten(findings), (diagnostic) => diagnostic.severity === "error"),
        );
        assert.isFalse(
          Array.some(loaded.diagnostics, (diagnostic) => diagnostic.locale === "en-XA"),
        );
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
          Array.map(diagnostics, (diagnostic) => [
            diagnostic.code,
            diagnostic.severity,
            diagnostic.file,
            diagnostic.messageId,
          ]),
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
          Array.map(diagnostics, (diagnostic) => [
            diagnostic.code,
            diagnostic.severity,
            diagnostic.file,
            diagnostic.locale,
            diagnostic.messageId,
          ]),
          [
            ["unknown-locale", "error", "translations/swiss.json", "de-CH", undefined],
            ["duplicate-translation", "warning", "translations/de.json", "de", "greeting"],
            // About the translation in use, so it names that one's file.
            ["missing-variable", "warning", "translations/app/de.json", "de", "greeting"],
          ],
        );
        assert.deepStrictEqual(
          Array.map(Array.take(diagnostics, 2), (diagnostic) => diagnostic.reason.message),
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
