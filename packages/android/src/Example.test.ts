// Generates `examples/android`: its resources and accessors, and the
// expectations its Robolectric tests check them against, formatted by the
// reference formatter. `vp test run -u` rewrites them.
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
import { Options, target } from "./AndroidTarget";
import { checks, escapes, type Sample } from "./__fixtures__/example";
import { appSamples, expectationsOf } from "./__fixtures__/expectations";
import { project } from "./__fixtures__/harness";
import { appOf, simulate } from "./__fixtures__/simulator";

const example = new URL("../../../examples/android/", import.meta.url).pathname;

const platform = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);

/** The files for some samples, and a Kotlin file of what each accessor gives. */
const emitted = Effect.fn("emitted")(function* (
  object: string,
  samples: ReadonlyArray<Sample>,
  options: typeof Options.Encoded,
  variants: Record.ReadonlyRecord<string, string> = {},
) {
  const lowered = yield* project(samples, { variants });
  const decoded = yield* Schema.decodeEffect(Options)(options);
  const files = yield* target.emit(lowered, decoded);
  assert.deepStrictEqual(
    Array.flatMap(lowered.messages, (message) => target.check?.(message, decoded) ?? []),
    [],
  );
  const app = appOf(files, lowered.messages, decoded);
  const expectations = yield* expectationsOf(
    {
      object,
      instant: { name: "java.time.Instant", make: "Instant.ofEpochMilli" },
      taken: ["res"],
    },
    samples,
    lowered,
    (id, locale, params, expected) =>
      Effect.map(simulate(app, id, locale, params), (simulated) =>
        assert.strictEqual(simulated, expected, `${id} in ${locale}`),
      ),
  );

  return { files, expectations };
});

const kotlin = { package: "com.example.basket.l10n", namespace: "com.example.basket" };

describe("the Android example", () => {
  it.layer(Layer.mergeAll(platform, Testing.reference))((scoped) => {
    scoped.effect(
      "is generated, and its expectations are what its resources give",
      () =>
        Effect.gen(function* () {
          const path = yield* Path.Path;
          const samples = yield* appSamples();
          assert.isTrue(
            Array.every(samples, (sample) => Array.isReadonlyArrayNonEmpty(sample.cases)),
          );
          const app = yield* emitted(
            "L10n",
            samples,
            { kotlin: { ...kotlin, compose: true } },
            { "en-AU": "en" },
          );
          const checked = yield* emitted("ChecksL10n", checks, {
            kotlin: { ...kotlin, name: "ChecksL10n", access: "internal" },
            file: "strings",
            bidiIsolation: "default",
          });
          const escaped = yield* emitted("EscapesL10n", escapes, {
            kotlin: { ...kotlin, name: "EscapesL10n", access: "internal" },
          });
          const folder = path.join(example, "app", "src");
          yield* expectGoldenTree(app.files, path.join(folder, "main", "l10n"));
          yield* Effect.forEach(
            Record.toEntries({ checks: checked, escapes: escaped }),
            ([name, { files }]) =>
              expectGoldenTree(
                // The app has its own list of locales.
                Record.filter(files, (_, file) => !file.startsWith("res/xml/")),
                path.join(folder, "debug", name),
              ),
            { concurrency: 1, discard: true },
          );
          yield* expectGoldenTree(
            { ...app.expectations, ...checked.expectations, ...escaped.expectations },
            path.join(folder, "test", "generated"),
          );
        }),
      // About 4,000 cases, each formatted twice: too near the default timeout on a CI runner.
      30_000,
    );
  });
});
