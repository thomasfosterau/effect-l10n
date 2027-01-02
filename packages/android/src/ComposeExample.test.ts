// Generates `examples/compose`: its resources and accessors, and the
// expectations its tests check them against on each platform, formatted by
// the reference formatter. `vp test run -u` rewrites them.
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
import { ComposeOptions, composeTarget } from "./ComposeTarget";
import { checks, composeChecks, escapes, type Sample } from "./__fixtures__/example";
import { appSamples, expectationsOf } from "./__fixtures__/expectations";

const example = new URL("../../../examples/compose/shared/src/", import.meta.url).pathname;

const platform = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);

const kotlin = { package: "com.example.basket.l10n", resources: "com.example.basket.resources" };

/** The files for the samples the target supports, their expectations, and why it doesn't the rest. */
const emitted = Effect.fn("emitted")(function* (
  object: string,
  samples: ReadonlyArray<Sample>,
  options: typeof ComposeOptions.Encoded,
  variants: Record.ReadonlyRecord<string, string> = {},
) {
  const decoded = yield* Schema.decodeEffect(ComposeOptions)(options);
  const all = yield* Testing.project(composeTarget, samples, { variants });
  const unsupported = Record.fromEntries(
    Array.flatMap(all.messages, (message) => {
      const found = composeTarget.check?.(message, decoded) ?? [];
      return Array.isReadonlyArrayEmpty(found)
        ? []
        : [[message.id, Array.dedupe(Array.map(found, ({ feature }) => feature))] as const];
    }),
  );
  const supported = Array.filter(samples, ({ id }) => !Record.has(unsupported, id));
  const lowered = yield* Testing.project(composeTarget, supported, { variants });
  const expectations = yield* expectationsOf(
    {
      object,
      instant: { name: "kotlin.time.Instant", make: "Instant.fromEpochMilliseconds" },
      taken: ["environment", "it"],
    },
    supported,
    lowered,
    () => Effect.void,
  );
  const files = yield* composeTarget.emit(lowered, decoded);

  return { files, expectations, unsupported };
});

describe("the Compose Multiplatform example", () => {
  it.layer(Layer.mergeAll(platform, Testing.reference))((scoped) => {
    scoped.effect(
      "is generated, with its expectations",
      () =>
        Effect.gen(function* () {
          const path = yield* Path.Path;
          const app = yield* emitted("L10n", yield* appSamples(), { kotlin }, { "en-AU": "en" });
          const checked = yield* emitted("ChecksL10n", [...checks, ...composeChecks], {
            kotlin: { ...kotlin, name: "ChecksL10n", access: "internal" },
            file: "checks",
            prefix: "checks_",
          });
          const escaped = yield* emitted("EscapesL10n", escapes, {
            kotlin: { ...kotlin, name: "EscapesL10n", access: "internal" },
            file: "escapes",
            prefix: "escapes_",
          });
          assert.deepStrictEqual([app.unsupported, escaped.unsupported], [{}, {}]);
          assert.deepStrictEqual(Record.values(checked.unsupported), [
            [":currency option currency set by a variable"],
            [":datetime option timeZoneStyle"],
            [":date calendar islamic-umalqura"],
          ]);
          yield* expectGoldenTree(app.files, path.join(example, "commonMain", "l10n"));
          yield* expectGoldenTree(
            { ...checked.files, ...escaped.files },
            path.join(example, "commonTest", "l10n"),
          );
          yield* expectGoldenTree(
            { ...app.expectations, ...checked.expectations, ...escaped.expectations },
            path.join(example, "commonTest", "generated"),
          );
        }),
      30_000,
    );
  });
});
