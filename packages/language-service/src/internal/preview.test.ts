import { describe, it, assert } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Formatter } from "@thomasfosterau/effect-l10n/messageformat/Formatter";
import { FunctionRegistry } from "@thomasfosterau/effect-l10n/messageformat/FunctionRegistry";
import * as Parser from "@thomasfosterau/effect-l10n/messageformat/Parser";
import { preview } from "./preview";

const rows = Effect.fn("rows")(function* (source: string, locale = "en") {
  const formatter = yield* Formatter;
  const message = yield* Parser.parse(source);

  return Array.map(preview(formatter, message, locale), ({ keys, text }) => [keys, text]);
});

describe("preview", () => {
  it.layer(Formatter.layer.pipe(Layer.provide(FunctionRegistry.layer)))((scoped) => {
    scoped.effect("shows a parameter by its name, or a sample of what its function takes", () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(yield* rows("{$name}: {$total :currency currency=EUR}", "de"), [
          ["", "name: 1.234,50\u00a0€"],
        ]);
      }),
    );

    scoped.effect("finds a number for every plural category", () =>
      Effect.gen(function* () {
        const source =
          ".input {$n :integer}\n.match $n\nzero {{z{$n}}}\none {{o{$n}}}\ntwo {{t{$n}}}\nfew {{f{$n}}}\nmany {{m{$n}}}\n42 {{x}}\n* {{*{$n}}}";
        assert.deepStrictEqual(yield* rows(source, "ar-EG-u-nu-latn"), [
          ["zero", "z0"],
          ["one", "o1"],
          ["two", "t2"],
          ["few", "f3"],
          ["many", "m11"],
          ["42", "x"],
          ["*", "*100"],
        ]);
      }),
    );

    scoped.effect("shows each combination of two selectors, through a local variable", () =>
      Effect.gen(function* () {
        const source =
          ".input {$n :number}\n.local $others = {$n :offset subtract=1}\n.input {$who :string}\n.match $others $who\n0 me {{Only me}}\none * {{{$who} and {$others} other}}\n* * {{{$who} and {$others} others}}";
        assert.deepStrictEqual(yield* rows(source), [
          ["0 me", "Only me"],
          ["one *", "who and 1 other"],
          ["* *", "who and 0 others"],
        ]);
      }),
    );

    scoped.effect("shows something for a locale that isn't one", () =>
      Effect.gen(function* () {
        const source = ".input {$n :integer}\n.match $n\none {{o}}\n* {{{$n}}}";
        assert.strictEqual((yield* rows(source, "not_a_locale")).length, 1);
      }),
    );

    scoped.effect("leaves out a variant nothing selects", () =>
      Effect.gen(function* () {
        const source = ".input {$n :integer}\n.match $n\nfew {{f}}\n* {{{$n}}}";
        assert.deepStrictEqual(yield* rows(source), [["*", "1"]]);
      }),
    );
  });
});
