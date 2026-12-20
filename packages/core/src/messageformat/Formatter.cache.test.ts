import { afterEach, assert, describe, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import { Formatter, formatToString } from "./Formatter";
import { FunctionRegistry } from "./FunctionRegistry";
import { parseResult } from "./Parser";
import * as Validation from "./Validation";

afterEach(() => {
  vi.restoreAllMocks();
});

const parse = (source: string) =>
  Result.match(parseResult(source), {
    onFailure: (error) => assert.fail(error.message),
    onSuccess: (message) => message,
  });

describe("Formatter caching", () => {
  it.layer(Formatter.layer.pipe(Layer.provide(FunctionRegistry.layer)))((scoped) => {
    scoped.effect("validates each message identity once", () =>
      Effect.gen(function* () {
        const check = vi.spyOn(Validation, "check");
        const message = parse("Hello, {$name}!");
        const options = { locale: "en", params: { name: "Ali" } };
        yield* formatToString(message, options);
        yield* formatToString(message, options);
        assert.strictEqual(check.mock.calls.length, 1);
        yield* formatToString(parse("Hello, {$name}!"), options);
        assert.strictEqual(check.mock.calls.length, 2);
      }),
    );
  });
});
