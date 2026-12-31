import { describe, expect, it } from "@effect/vitest";
import { failingSeeds } from "@thomasfosterau/effect-l10n-testing";
import type * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { parse } from "./Parser";
import { serialize } from "./Serializer";

const MESSAGES: Array.NonEmptyReadonlyArray<string> = [
  "Hello {$name :string @x=1}!",
  ".input {$n :number minimumFractionDigits=2}\n.local $y = {|a\\|b| :f:g opt=$z u:id=q}\n.match $n $y\n0 one {{none}}\n* * {{a {#b k=|v| @c}t{/b} {#i /} \\{ {1.5e3 :integer} }}",
  " \u2068.x\u3000",
];

/** What a message serializes to is a fixed point of parsing and serializing. */
const readsBack = (source: string) =>
  Effect.gen(function* () {
    const written = serialize(yield* parse(source));

    return serialize(yield* Effect.orDie(parse(written))) === written;
  });

describe("mutated messages", () => {
  it.effect("fail with a typed error or read back as they were written", () =>
    Effect.gen(function* () {
      expect(yield* failingSeeds(MESSAGES, readsBack)).toEqual([]);
    }),
  );
});
