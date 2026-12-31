import { assert, describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { MessageId } from "../Catalog";
import type { Case, Unit } from "../Exchange";
import { Locale } from "../Locale";
import * as DataModel from "../messageformat/DataModel";
import { parseResult } from "../messageformat/Parser";
import { serialize } from "../messageformat/Serializer";
import { hashSource, type Source, Translation } from "../Translation";
import { join, split } from "./exchange";

const parse = (source: string) =>
  Result.match(parseResult(source), {
    onFailure: (error) => assert.fail(`${source}: ${error.message}`),
    onSuccess: (message) => message,
  });

const sourceOf = (source: string): Source => ({
  id: "items",
  source,
  message: parse(source),
  doNotTranslate: false,
});

const given = (
  source: string,
  locale: string,
  options: { readonly target?: string; readonly isStale?: boolean } = {},
): Unit =>
  split({
    source: sourceOf(source),
    description: Option.none(),
    locale,
    translation: Option.map(
      Option.fromUndefinedOr(options.target),
      (target) =>
        new Translation({
          messageId: MessageId.make("items"),
          locale: Schema.decodeSync(Locale)(locale),
          source: target,
          message: parse(target),
          state: "reviewed",
        }),
    ),
    isStale: options.isStale ?? false,
    inherited: Option.none(),
  });

const write = (pattern: DataModel.Pattern) => serialize(new DataModel.PatternMessage({ pattern }));

/** Each case's source and translation as MessageFormat 2. */
const texts = (unit: Unit) => {
  return Array.map(unit.cases, ({ id, source, target }) =>
    Array.join([id, write(source), ...Option.toArray(Option.map(target, write))], " | "),
  );
};

const joined = (unit: Unit): string =>
  Result.match(join(unit), {
    onFailure: (details) => `failed: ${details}`,
    onSuccess: Option.match({
      onNone: () => "untranslated",
      onSome: ({ message, state }) =>
        `${serialize(message)}${Option.match(state, { onNone: () => "", onSome: (one) => ` (${one})` })}`,
    }),
  });

const patternOf = (text: string): DataModel.Pattern => {
  const message = parse(text);
  return message.type === "message" ? message.pattern : [];
};

/** A unit whose cases have the texts given by ID, as a tool would leave them. */
const translated = (
  unit: Unit,
  targets: { readonly [id: string]: string },
  state: Case["state"] = Option.none(),
): Unit =>
  Struct.assign(unit, {
    cases: Array.map(unit.cases, (one): Case => {
      const text = targets[one.id];
      return text === undefined
        ? one
        : {
            ...one,
            target: Option.some(patternOf(text)),
            state,
          };
    }),
  });

const items = ".input {$count :number}\n.match $count\none {{{$count} item}}\n* {{{$count} items}}";

const noteOf = (unit: Unit, category: string) =>
  Option.map(
    Array.findFirst(unit.notes, (note) => note.category === category),
    ({ text }) => text,
  );

/** The message with a last variant and none that repeats, as one that is valid has. */
const whole = (message: DataModel.Message): DataModel.Message => {
  if (message.type === "message") return message;
  const last = new DataModel.Variant({
    keys: Array.map(message.selectors, () => new DataModel.CatchallKey({})),
    value: ["last"],
  });
  const variants = Array.filter(
    message.variants,
    ({ keys }) => keys.length === message.selectors.length && keys.some(({ type }) => type !== "*"),
  );
  return new DataModel.SelectMessage({
    declarations: message.declarations,
    selectors: message.selectors,
    variants: Array.append(
      Array.dedupeWith(variants, (first, second) => Equal.equals(first.keys, second.keys)),
      last,
    ),
  });
};

const isBlank = (message: DataModel.Message): boolean =>
  message.type === "message" && message.pattern.every((part) => part === "");

describe("split", () => {
  it("has a case for every plural category of the target language", () => {
    const polish = given(items, "pl");
    assert.deepStrictEqual(texts(polish), [
      "one | {$count} item",
      "few | {$count} items",
      "many | {$count} items",
      "other | {$count} items",
    ]);
    assert.deepStrictEqual(
      noteOf(polish, "cases"),
      Option.some(
        [
          "one: $count is 1",
          "few: $count is 2, 3, 4, 22, …",
          "many: $count is 0, 5, 6, 7, …",
          "other: any other $count, such as 0.5, 1.5",
        ].join("\n"),
      ),
    );
    assert.deepStrictEqual(texts(given(items, "ja")), ["other | {$count} items"]);
  });

  it("keeps exact numbers and other keys, and expands each plural selector", () => {
    const source = [
      ".input {$count :number}",
      ".input {$who :string}",
      ".match $count $who",
      "1 |the cat| {{the cat}}",
      "one * {{one}}",
      "* * {{all}}",
    ].join("\n");
    assert.deepStrictEqual(texts(given(source, "pl")), [
      "1.the_20_cat | the cat",
      "one.other | one",
      "few.other | all",
      "many.other | all",
      "other.other | all",
    ]);
  });

  it("lines a translation up with the source, whatever its order", () => {
    const target =
      ".input {$count :number}\n.match $count\nfew {{{$count} pozycje}}\n0 {{pusto}}\n* {{{$count} pozycji}}";
    const unit = given(items, "pl", { target });
    assert.deepStrictEqual(texts(unit), [
      "few | {$count} items | {$count} pozycje",
      "0 | {$count} items | pusto",
      "one | {$count} item",
      "many | {$count} items",
      "other | {$count} items | {$count} pozycji",
    ]);
    assert.strictEqual(joined(unit), `${target} (reviewed)`);
  });

  it("starts afresh when a stale translation selects on something else", () => {
    const unit = given(items, "de", { target: "{$count} Dinge", isStale: true });
    assert.deepStrictEqual(texts(unit), ["one | {$count} item", "other | {$count} items"]);
    assert.deepStrictEqual(
      noteOf(unit, "stale"),
      Option.some("The source has changed since this was translated as: {$count} Dinge"),
    );
  });

  it("gives a stale translation no state, so that it is translated again", () => {
    const unit = given("Save it", "de", { target: "Speichern", isStale: true });
    assert.deepStrictEqual(texts(unit), ["other | Save it | Speichern"]);
    assert.strictEqual(joined(unit), "Speichern");
  });
});

describe("join", () => {
  it("gives the message the translator's cases make", () => {
    const unit = translated(given(items, "pl"), {
      one: "{$count} pozycja",
      few: "{$count} pozycje",
      other: "{$count} pozycji",
    });
    assert.strictEqual(
      joined(unit),
      ".input {$count :number}\n.match $count\none {{{$count} pozycja}}\nfew {{{$count} pozycje}}\n* {{{$count} pozycji}}",
    );
  });

  it("counts empty texts as untranslated, but needs the last case", () => {
    const unit = given(items, "de");
    assert.strictEqual(joined(unit), "untranslated");
    assert.strictEqual(joined(translated(unit, { one: "", other: "" })), "untranslated");
    assert.strictEqual(
      joined(translated(unit, { one: "{$count} Ding" })),
      "failed: it has no translation for other, which every message needs",
    );
  });

  it("takes the least advanced state", () => {
    const unit = translated(given(items, "de"), { one: "a" }, Option.some("final"));
    const stateWith = (other: Case["state"]) =>
      Result.map(
        join(translated(unit, { other: "b" }, other)),
        Option.flatMap(({ state }) => state),
      );
    assert.deepStrictEqual(
      stateWith(Option.some("reviewed")),
      Result.succeed(Option.some("reviewed")),
    );
    assert.deepStrictEqual(stateWith(Option.some("new")), Result.succeed(Option.some("new")));
    assert.deepStrictEqual(stateWith(Option.none()), Result.succeed(Option.none()));
  });

  it("counts copies of the source, in every plural category, as new", () => {
    const unit = given(items, "pl");
    const copied = Array.map(unit.cases, (one) => ({ ...one, target: Option.some(one.source) }));
    assert.isTrue(joined({ ...unit, cases: copied }).endsWith("(new)"));
  });

  it("rejects a case the tool made up", () => {
    const unit = translated(given(items, "de"), { one: "a", other: "b" });
    assert.strictEqual(
      joined({ ...unit, cases: Array.map(unit.cases, (one) => ({ ...one, id: `${one.id}.x` })) }),
      "failed: one.x isn't one of its cases",
    );
  });

  it("keeps a case that is empty on purpose", () => {
    const target = ".input {$count :number}\n.match $count\n0 {{}}\none {{ein Ding}}\n* {{Dinge}}";
    assert.strictEqual(joined(given(items, "de", { target })), `${target} (reviewed)`);
  });

  // Whatever a translation is, exporting it and importing it unchanged gives
  // the same message, so the import leaves it alone.
  it.prop("undoes split", { message: DataModel.Message }, ({ message }) => {
    const target = serialize(whole(message));
    const back = join(given(items, "pl", { target }));
    assert.isTrue(Result.isSuccess(back));
    if (Result.isSuccess(back)) {
      Option.match(back.success, {
        onNone: () => assert.isTrue(isBlank(whole(message)), target),
        onSome: (one) => assert.strictEqual(hashSource(serialize(one.message)), hashSource(target)),
      });
    }
  });
});
