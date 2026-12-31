import { assert, describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { expectTypeOf } from "vite-plus/test";
import * as Message from "./Message";
import * as Mf from "./Mf";
import { Formatter, formatToString } from "./messageformat/Formatter";
import { FunctionRegistry } from "./messageformat/FunctionRegistry";
import { params } from "./messageformat/Params";
import { parseResult } from "./messageformat/Parser";
import { validateResult } from "./messageformat/Validation";

const name = Mf.param("name");
const count = Mf.integer("count");
const tone = Mf.param("tone", Schema.Literals(["formal", "casual"]));

describe("patterns", () => {
  it("writes text and placeholders", () => {
    assert.strictEqual(Mf.toSource(Mf.t`Hello, ${name}!`), "Hello, {$name}!");
    assert.strictEqual(
      Mf.toSource(Mf.t`Total: ${Mf.currency("amount", { currency: "EUR" })}`),
      "Total: {$amount :currency currency=EUR}",
    );
    assert.strictEqual(Mf.toSource(Mf.t`${1} {braces} \\ ${"text"}`), "1 \\{braces\\} \\\\ text");
  });

  it("calls the l10n: functions", () => {
    const names = Mf.list("names", { type: "disjunction" });
    assert.strictEqual(
      Mf.toSource(Mf.t`${names}, ${Mf.relativeTime("days", { unit: "day", numeric: "auto" })}`),
      "{$names :l10n:list type=disjunction}, {$days :l10n:relativeTime unit=day numeric=auto}",
    );
    expectTypeOf<Mf.ParamsOf<typeof names>>().toEqualTypeOf<{
      readonly names: ReadonlyArray<string>;
    }>();
  });

  it("formats a variable again, and takes variables as options", () => {
    const amount = Mf.number("amount");
    const code = Mf.param("code");
    assert.strictEqual(
      Mf.toSource(
        Mf.t`${amount} (${Mf.currency(amount, { currency: code, currencyDisplay: "code" })})`,
      ),
      "{$amount :number} ({$amount :currency currency=$code currencyDisplay=code})",
    );
  });

  it("nests fragments and markup", () => {
    const link = Mf.markup("link", Mf.t`the ${Mf.param("doc")}`, { href: Mf.param("url") });
    assert.strictEqual(
      Mf.toSource(Mf.t`Read ${link}.${Mf.standalone("br")}`),
      "Read {#link href=$url}the {$doc}{/link}.{#br /}",
    );
  });
});

describe("selection", () => {
  it("lifts a plural to a top-level match", () => {
    assert.strictEqual(
      Mf.toSource(
        Mf.t`${name} has ${Mf.plural(count, { one: "one item", other: Mf.t`${count} items` })}.`,
      ),
      [
        ".input {$count :integer}",
        ".match $count",
        "one {{{$name} has one item.}}",
        "* {{{$name} has {$count} items.}}",
      ].join("\n"),
    );
  });

  it("multiplies out several selectors and shares a repeated one", () => {
    const inner = Mf.plural("n", { one: "a thing", other: "things" });
    const message = Mf.t`${Mf.select(tone, { formal: "Dear", other: "Hi" })} ${name}, ${Mf.plural(
      "n",
      { 0: "nothing", other: inner },
    )}`;
    const model = Mf.toModel(message);
    assert.deepStrictEqual(
      model.type === "select" ? Array.map(model.selectors, (selector) => selector.name) : [],
      ["tone", "n"],
    );
    // tone: formal, *; n: 0, one, *.
    assert.strictEqual(model.type === "select" ? model.variants.length : 0, 6);
    const source = Mf.toSource(message);
    assert.include(source, ".input {$tone :string}\n.input {$n :number}");
    assert.include(source, "formal one {{Dear {$name}, a thing}}");
    assert.include(source, "* * {{Hi {$name}, things}}");
  });

  it("selects ordinals with the variable's own function", () => {
    assert.strictEqual(
      Mf.toSource(Mf.t`${Mf.ordinal(count, { one: Mf.t`${count}st`, other: Mf.t`${count}th` })}`),
      [
        ".input {$count :integer select=ordinal}",
        ".match $count",
        "one {{{$count :integer}st}}",
        "* {{{$count :integer}th}}",
      ].join("\n"),
    );
  });

  it("rejects one variable selected two ways", () => {
    const both = Mf.t`${Mf.plural(count, { other: "a" })}${Mf.ordinal(count, { other: "b" })}`;
    assert.throws(() => Mf.toSource(both), Mf.ConflictingSelector);
  });

  it.layer(Formatter.layer.pipe(Layer.provide(FunctionRegistry.layer)))((scoped) => {
    scoped.effect("formats the variant each combination chooses", () =>
      Effect.gen(function* () {
        const items = Mf.toModel(
          Mf.t`${name} has ${Mf.plural(count, { 0: "no items", one: "one item", other: Mf.t`${count} items` })}`,
        );
        const format = (total: number) =>
          formatToString(items, {
            locale: "en",
            params: { name: "Ali", count: total },
            bidiIsolation: "none",
          });
        assert.strictEqual((yield* format(0)).value, "Ali has no items");
        assert.strictEqual((yield* format(1)).value, "Ali has one item");
        assert.strictEqual((yield* format(5)).value, "Ali has 5 items");
      }),
    );
  });
});

describe("messages", () => {
  it("makes a Message whose params are its parts'", () => {
    const items = Mf.message`${Mf.select(tone, { formal: "Dear", other: "Hi" })} ${name}: ${Mf.plural(
      count,
      {
        one: "one item",
        other: Mf.t`${count} items at ${Mf.currency("price", { currency: Mf.param("code") })}`,
      },
    )}`;
    assert.isTrue(Message.isMessage(items));
    expectTypeOf<Message.Params<typeof items>>().toEqualTypeOf<{
      readonly tone: "formal" | "casual";
      readonly name: string | number | boolean | bigint;
      readonly count: number;
      readonly price: number | { readonly value: number; readonly currency: string };
      readonly code: string | number | boolean | bigint;
    }>();
    expectTypeOf<Message.Params<ReturnType<typeof Mf.message<[]>>>>().toEqualTypeOf<Mf.None>();
  });

  it("needs no other when every key has a case", () => {
    const greeting = Mf.select(tone, { formal: "Good day", casual: "Hi" });
    assert.strictEqual(
      Mf.toSource(greeting),
      Mf.toSource(Mf.select(tone, { formal: "Good day", other: "Hi" })),
    );
    type Every = { readonly formal: "x"; readonly casual: "y" };
    type Some = { readonly formal: "x" };
    expectTypeOf<Every>().toExtend<Parameters<typeof Mf.select<typeof tone, Every>>[1]>();
    expectTypeOf<Some>().not.toExtend<Mf.SelectCases<"formal" | "casual">>();
    expectTypeOf<Some>().not.toExtend<Mf.SelectCases<string>>();
    expectTypeOf<Some>().not.toExtend<Mf.SelectCases<`x-${string}`>>();
    expectTypeOf<Mf.None>().not.toExtend<Mf.SelectCases<never>>();
  });

  it("checks keys and options at compile time", () => {
    expectTypeOf<{ readonly one: "x" }>().not.toExtend<Mf.Cases<Mf.PluralKey>>();
    expectTypeOf<{ readonly one: "x"; readonly 0: "y"; readonly other: "z" }>().toExtend<
      Mf.Cases<Mf.PluralKey>
    >();
    type Wrong = { readonly single: "x"; readonly other: "y" };
    expectTypeOf<Wrong>().not.toExtend<Parameters<typeof Mf.plural<"n", Wrong>>[1]>();
    type Rude = { readonly rude: "x"; readonly other: "y" };
    expectTypeOf<Rude>().not.toExtend<Parameters<typeof Mf.select<typeof tone, Rude>>[1]>();
    type CurrencyOptions = NonNullable<Parameters<typeof Mf.currency>[1]>;
    expectTypeOf<{
      readonly currency: "EUR";
      readonly currencyDisplay: "code";
    }>().toExtend<CurrencyOptions>();
    expectTypeOf<{ readonly currencyDisplay: "loud" }>().not.toExtend<CurrencyOptions>();
  });

  it("annotates through pipe, keeping the params type", () => {
    const greeting = Mf.message`Hello, ${name}!`.pipe(
      Message.annotate({ description: "Dashboard header", tags: ["dashboard"] }),
      Message.annotate({ maxLength: 40, tags: ["header"] }),
    );
    assert.strictEqual(greeting.source, "Hello, {$name}!");
    assert.strictEqual(greeting.description, "Dashboard header");
    assert.strictEqual(greeting.maxLength, 40);
    assert.deepStrictEqual(greeting.tags, ["dashboard", "header"]);
    expectTypeOf<Message.Params<typeof greeting>>().toEqualTypeOf<{
      readonly name: string | number | boolean | bigint;
    }>();
  });
});

// A two-level spec of a fragment, generated and then built with `Mf`.
const Text = Schema.String.check(Schema.isPattern(/^[a-z {}\\|.$*#]*$/));
const Leaf = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("text"), text: Text }),
  Schema.Struct({
    kind: Schema.Literal("var"),
    name: Schema.Literals(["n", "s", "x"]),
    fn: Schema.Literals(["none", "integer", "string"]),
  }),
]);
const Leaves = Schema.Array(Leaf).check(Schema.isMaxLength(3));
const keyed = <K extends Schema.Top, B extends Schema.Top>(keys: K, body: B) =>
  Schema.Struct({
    keyed: Schema.Array(Schema.Tuple([keys, body])).check(Schema.isMaxLength(3)),
    other: body,
  });
const Inner = Schema.Union([
  Leaf,
  Schema.Struct({ kind: Schema.Literal("markup"), children: Leaves }),
  Schema.Struct({
    kind: Schema.Literal("plural"),
    name: Schema.Literals(["n", "m"]),
    cases: keyed(Schema.Literals(["zero", "one", "few", "1"]), Leaves),
  }),
  Schema.Struct({
    kind: Schema.Literal("select"),
    cases: keyed(Schema.Literals(["a", "b"]), Leaves),
  }),
]);
const Inners = Schema.Array(Inner).check(Schema.isMaxLength(3));
const Spec = Schema.Array(
  Schema.Union([
    Inner,
    Schema.Struct({
      kind: Schema.Literal("outer"),
      cases: keyed(Schema.Literals(["one"]), Inners),
    }),
  ]),
).check(Schema.isMaxLength(4));

type Node = (typeof Spec.Type)[number];

interface Keyed<K extends string> {
  readonly keyed: ReadonlyArray<readonly [K, ReadonlyArray<Node>]>;
  readonly other: ReadonlyArray<Node>;
}

const fragment = (spec: ReadonlyArray<Node>): Mf.Piece<unknown> =>
  Mf.concat(...Array.map(spec, build));

const casesOf = <K extends string>(cases: Keyed<K>) => ({
  ...Record.fromEntries(Array.map(cases.keyed, ([key, body]) => [key, fragment(body)] as const)),
  other: fragment(cases.other),
});

const build: (node: Node) => Mf.Part = Match.type<Node>().pipe(
  Match.discriminatorsExhaustive("kind")({
    text: (node): Mf.Part => node.text,
    var: (node): Mf.Part =>
      node.fn === "none"
        ? Mf.param(node.name)
        : node.fn === "integer"
          ? Mf.integer(node.name)
          : Mf.string(node.name),
    markup: (node): Mf.Part => Mf.markup("b", fragment(node.children)),
    plural: (node): Mf.Part => Mf.plural(node.name, casesOf(node.cases)),
    select: (node): Mf.Part => Mf.select("s", casesOf(node.cases)),
    outer: (node): Mf.Part => Mf.plural("o", casesOf(node.cases)),
  }),
);

// A repeated key keeps its last body, as `casesOf` does.
const namesInCases = <K extends string>(cases: Keyed<K>): ReadonlyArray<string> => [
  ...Array.flatMap(Record.values(Record.fromEntries(cases.keyed)), namesIn),
  ...namesIn(cases.other),
];

const namesIn = (spec: ReadonlyArray<Node>): ReadonlyArray<string> =>
  Array.flatMap(
    spec,
    Match.type<Node>().pipe(
      Match.discriminatorsExhaustive("kind")({
        text: (): ReadonlyArray<string> => [],
        var: (node): ReadonlyArray<string> => [node.name],
        markup: (node): ReadonlyArray<string> => namesIn(node.children),
        plural: (node): ReadonlyArray<string> => [node.name, ...namesInCases(node.cases)],
        select: (node): ReadonlyArray<string> => ["s", ...namesInCases(node.cases)],
        outer: (node): ReadonlyArray<string> => ["o", ...namesInCases(node.cases)],
      }),
    ),
  );

const sortedNames = (names: ReadonlyArray<string>) => Array.sort(Array.dedupe(names), Order.String);

it.prop(
  "builds valid MF2 that parses back to the same model and params",
  [Spec],
  ([spec]) => {
    const piece = fragment(spec);
    const model = Mf.toModel(piece);
    const source = Mf.toSource(piece);
    const reparsed = parseResult(source);
    assert.isTrue(Result.isSuccess(reparsed) && Equal.equals(reparsed.success, model), source);
    assert.isTrue(Result.isSuccess(validateResult(model)), source);
    assert.deepStrictEqual(
      sortedNames(Array.map(params(model), (param) => param.name)),
      sortedNames(namesIn(spec)),
    );
  },
  // Lifting multiplies variants, so a large spec takes a while to build.
  30_000,
);
