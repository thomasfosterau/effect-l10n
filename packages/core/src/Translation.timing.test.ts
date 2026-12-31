import { assert, describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { MessageId } from "./Catalog";
import { Locale } from "./Locale";
import { parseResult } from "./messageformat/Parser";
import { hashSource, type Source, Translation, validateAll } from "./Translation";

const parse = (text: string) =>
  Result.match(parseResult(text), {
    onFailure: (error) => assert.fail(error.message),
    onSuccess: (message) => message,
  });

const plural = ".input {$count :number} .match $count one {{{$count} item}} * {{{$count} items}}";

// Every fourth message selects on a plural; each locale leaves a tenth untranslated.
const project = (messages: number, locales: number) => {
  const targets = Array.makeBy(locales, (index) => `en-x-l${index}`);
  const sources: ReadonlyArray<Source> = Array.makeBy(messages, (index) => {
    const text = index % 4 === 0 ? plural : `Message ${index} for {$name}`;
    return {
      id: `m${index}`,
      source: text,
      message: parse(text),
      doNotTranslate: false,
      maxLength: 40,
    };
  });
  const hashes = Array.map(sources, (source) => hashSource(source.source));
  const translations = Array.flatMap(targets, (locale) =>
    Array.filterMap(sources, (source, index) =>
      index % 10 === 0
        ? Result.failVoid
        : Result.succeed(
            new Translation({
              messageId: Schema.decodeSync(MessageId)(source.id),
              locale: Schema.decodeSync(Locale)(locale),
              source: source.source,
              message: source.message,
              state: "translated",
              sourceHash: hashes[index] ?? "",
            }),
          ),
    ),
  );
  return { sources, translations, targets };
};

describe("validateAll", () => {
  // Well under a second on a laptop; the ceiling leaves room for slow CI
  // runners while still catching a lookup that scans every translation. The
  // test's own timeout is longer, since building the project isn't timed.
  it("validates 5,000 messages in 40 locales in linear time", () => {
    const { sources, translations, targets } = project(5_000, 40);
    const start = performance.now();
    const chains = Record.fromEntries(Array.map(targets, (locale) => [locale, [locale, "en"]]));
    const diagnostics = validateAll(sources, translations, {
      sourceLocale: "en",
      chains,
      partial: [],
    });
    const elapsed = performance.now() - start;
    assert.strictEqual(diagnostics.length, 500 * 40);
    assert.isBelow(elapsed, 5_000, `took ${Math.round(elapsed)} ms`);
  }, 30_000);
});
