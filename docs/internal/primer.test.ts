import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import { assert, describe, it } from "@effect/vitest";
import * as Testing from "@thomasfosterau/effect-l10n/compiler/Testing";
import * as Formatter from "@thomasfosterau/effect-l10n/messageformat/Formatter";
import * as Parser from "@thomasfosterau/effect-l10n/messageformat/Parser";
import * as Validation from "@thomasfosterau/effect-l10n/messageformat/Validation";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

const params = {
  name: "Ben",
  amount: 12.5,
  when: "2026-01-02T03:04:05Z",
  start: "2026-01-02T15:04:05Z",
  count: 2,
  place: 3,
  role: "admin",
};

describe("the MessageFormat 2 primer", () => {
  it.layer(Layer.mergeAll(NodeFileSystem.layer, Testing.reference))((scoped) => {
    scoped.effect("has only messages that are valid and format without an error", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const page = yield* fs.readFileString(`${import.meta.dirname}/../messageformat.md`);
        const sources = Array.map(
          Array.fromIterable(page.matchAll(/^```mf2\n([\s\S]*?)\n```$/gm)),
          ([, source = ""]) => source,
        );
        assert.isAbove(sources.length, 8);
        yield* Effect.forEach(
          sources,
          (source) =>
            Effect.gen(function* () {
              const message = yield* Parser.parse(source);
              assert.deepStrictEqual(Validation.check(message), [], source);
              const { errors } = yield* Formatter.formatToString(message, {
                locale: "en",
                params,
                timeZone: "UTC",
              });
              assert.deepStrictEqual(errors, [], source);
            }),
          { concurrency: 1, discard: true },
        );
      }),
    );
  });
});
