import { assert, describe, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as R from "effect/Record";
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
  const targets = Arr.makeBy(locales, (i) => `en-x-l${i}`);
  const sources: ReadonlyArray<Source> = Arr.makeBy(messages, (i) => {
    const text = i % 4 === 0 ? plural : `Message ${i} for {$name}`;
    return {
      id: `m${i}`,
      source: text,
      message: parse(text),
      doNotTranslate: false,
      maxLength: 40,
    };
  });
  const hashes = Arr.map(sources, (source) => hashSource(source.source));
  const translations = Arr.flatMap(targets, (locale) =>
    Arr.filterMap(sources, (source, i) =>
      i % 10 === 0
        ? Result.failVoid
        : Result.succeed(
            new Translation({
              messageId: Schema.decodeSync(MessageId)(source.id),
              locale: Schema.decodeSync(Locale)(locale),
              source: source.source,
              message: source.message,
              state: "translated",
              sourceHash: hashes[i] ?? "",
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
    const chains = R.fromEntries(Arr.map(targets, (locale) => [locale, [locale, "en"]]));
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
