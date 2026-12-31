import { assert, describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { frame, unframe } from "./protocol";

const Size = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }));

const encoder = new TextEncoder();

const read = (bytes: Uint8Array, size: number) =>
  Stream.fromIterable(Array.chunksOf(Array.fromIterable(bytes), size)).pipe(
    Stream.map((chunk) => Uint8Array.from(chunk)),
    unframe,
    Stream.runCollect,
  );

describe("protocol", () => {
  it.effect.prop(
    "reads back what it frames, however the bytes are split",
    [Schema.Array(Schema.String), Size],
    ([bodies, size]) =>
      Effect.gen(function* () {
        // Lone surrogates have no bytes of their own.
        const sent = Array.map(bodies, (body) => new TextDecoder().decode(encoder.encode(body)));
        const bytes = encoder.encode(Array.join(Array.map(sent, frame), ""));
        assert.deepStrictEqual(yield* read(bytes, size), sent);
      }),
  );

  it.effect("takes the length from among other headers, in any case", () =>
    Effect.gen(function* () {
      const text = "Content-Type: application/vscode-jsonrpc\r\ncontent-length: 2\r\n\r\n{}";
      assert.deepStrictEqual(yield* read(encoder.encode(text), 7), ["{}"]);
    }),
  );
});
