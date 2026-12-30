import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { expect } from "vite-plus/test";
import { page } from "./reference";

/** The page isn't what `config.md` has; the cause holds the diff. */
class Outdated extends Schema.TaggedError<Outdated, { readonly brand: unique symbol }>()(
  "Outdated",
  { cause: Schema.Defect() },
) {}

describe("the config reference", () => {
  it.effect("is what the schemas say, with every key described", () =>
    Effect.gen(function* () {
      const markdown = yield* page;
      assert.notInclude(markdown, "has no description");
      yield* Effect.tryPromise({
        try: () => expect(markdown).toMatchFileSnapshot("../config.md"),
        catch: (cause) => new Outdated({ cause }),
      });
    }),
  );
});
