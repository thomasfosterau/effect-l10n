import { assert, describe, it } from "@effect/vitest";
import type { Case, Document, Unit } from "@thomasfosterau/effect-l10n/Exchange";
import * as DataModel from "@thomasfosterau/effect-l10n/messageformat/DataModel";
import { parseResult } from "@thomasfosterau/effect-l10n/messageformat/Parser";
import { serialize } from "@thomasfosterau/effect-l10n/messageformat/Serializer";
import { expectGoldenTree, layer as nodeLayer } from "@thomasfosterau/effect-l10n-testing";
import * as Xsd from "@thomasfosterau/effect-xml/Xsd";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import core from "./__conformance__/xliff_core_2.0.xsd?raw";
import metadata from "./__conformance__/metadata.xsd?raw";
import xml from "./__conformance__/xml.xsd?raw";
import { xliff2 } from "./Xliff";

const format = xliff2();

const golden = `${import.meta.dirname}/__golden__`;

const pattern = (source: string): DataModel.Pattern =>
  Result.match(parseResult(source), {
    onFailure: (error) => assert.fail(error.message),
    onSuccess: (message) => (message.type === "message" ? message.pattern : []),
  });

const one = (source: string, target?: string, state?: "translated" | "final"): Case => ({
  id: "other",
  source: pattern(source),
  target: Option.map(Option.fromUndefinedOr(target), pattern),
  state: Option.fromUndefinedOr(state),
});

const unit = (id: string, source: string, cases: ReadonlyArray<Case>): Unit => ({
  id,
  source,
  structure: "",
  isStale: false,
  notes: [],
  cases,
});

const german = (...units: ReadonlyArray<Unit>): Document => ({
  sourceLocale: "en",
  locale: "de",
  units,
});

const greeting = german({
  ...unit("home.greeting", "Hello, {$name}! {#b}Read {$count :integer} more{/b}", [
    one(
      "Hello, {$name}! {#b}Read {$count :integer} more{/b}",
      "{#b}{$count :integer} weitere lesen{/b}, {$name}!",
      "final",
    ),
  ]),
  isStale: true,
  notes: [
    { category: "description", text: "On the home page" },
    { category: "context", text: "Friendly <not> formal & short" },
  ],
});

/** An error for a file the XLIFF 2 schema doesn't allow. */
const validate = Effect.fnUntraced(function* (text: string) {
  const model = yield* Xsd.compile(
    `<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">
      <xs:import namespace="urn:oasis:names:tc:xliff:document:2.0" schemaLocation="core.xsd"/>
      <xs:import namespace="urn:oasis:names:tc:xliff:metadata:2.0" schemaLocation="metadata.xsd"/>
    </xs:schema>`,
    {
      documents: {
        "core.xsd": core,
        "metadata.xsd": metadata,
        "informativeCopiesOf3rdPartySchemas/w3c/xml.xsd": xml,
      },
    },
  );
  yield* Xsd.parse(model, text);
});

// What the format needn't keep: adjacent text parts, which are one text.
const mergeText = (parts: DataModel.Pattern): DataModel.Pattern =>
  Array.reduce(parts, Array.empty<DataModel.Pattern[number]>(), (merged, part) => {
    const last = merged.at(-1);
    return Predicate.isString(part) && Predicate.isString(last)
      ? [...merged.slice(0, -1), last + part]
      : [...merged, part];
  });

/** A file with one unit, whose content after the metadata is `body`. */
const file = (
  body: string,
  options: { readonly namespace?: string; readonly metadata?: string } = {},
) => `<xliff xmlns="${options.namespace ?? "urn:oasis:names:tc:xliff:document:2.0"}" version="2.0" srcLang="en" trgLang="de">
  <file id="f"><group id="g"><unit id="greeting">
    ${
      options.metadata ??
      `<m:metadata xmlns:m="urn:oasis:names:tc:xliff:metadata:2.0"><m:metaGroup category="effect-l10n">
        <m:meta type="source">Hi {$name}</m:meta><m:meta type="structure"/>
      </m:metaGroup></m:metadata>`
    }
    <originalData>
      <data id="d1">{$name}</data><data id="d2">{#b}</data><data id="d3">{/b}</data>
    </originalData>
    ${body}
  </unit></group></file>
</xliff>`;

/** What a file's one unit reads as: its translation in MessageFormat 2, or its problem. */
const target = (text: string) =>
  Effect.map(format.read(text), ({ units, problems }) =>
    Array.join(
      [
        ...Array.map(problems, ({ id, details }) => `${id}: ${details}`),
        ...Array.map(units, ({ cases }) =>
          serialize(
            new DataModel.PatternMessage({
              pattern: Array.flatMap(cases, (each) => Option.getOrElse(each.target, () => [])),
            }),
          ),
        ),
      ],
      ", ",
    ),
  );

const source =
  '<source>Hi <ph id="1" dataRef="d1"/> <pc id="2" dataRefStart="d2" dataRefEnd="d3">you</pc></source>';

describe("xliff2", () => {
  it.layer(nodeLayer)((scoped) => {
    scoped.effect("writes codes, notes and states as XLIFF has them", () =>
      Effect.gen(function* () {
        const text = yield* format.write(greeting);
        yield* validate(text);
        yield* expectGoldenTree({ "greeting.xlf": text }, golden);
      }),
    );
  });

  it.effect("reads back what it wrote", () =>
    Effect.gen(function* () {
      const reading = yield* Effect.flatMap(format.write(greeting), format.read);
      assert.deepStrictEqual(reading.problems, []);
      assert.isTrue(
        Equal.equals(
          reading.units,
          Array.map(greeting.units, (each) => ({ ...each, notes: [] })),
        ),
      );
    }),
  );

  it.effect.prop(
    "writes any text and reads the same back",
    { from: DataModel.Pattern, to: DataModel.Pattern },
    ({ from, to }) =>
      Effect.gen(function* () {
        const cases = [
          { id: "one", source: mergeText(from), target: Option.none(), state: Option.none() },
          {
            id: "other",
            source: mergeText(from),
            target: Option.some(mergeText(to)),
            state: Option.none(),
          },
        ];
        const written = yield* Effect.result(format.write(german(unit("any", "…", cases))));
        if (Result.isFailure(written)) {
          assert.include(written.failure.details, "any: it has a character that XML can't hold");
          return;
        }
        yield* validate(written.success);
        const reading = yield* format.read(written.success);
        assert.deepStrictEqual(reading.problems, []);
        assert.isTrue(Equal.equals(reading.units[0]?.cases, cases), written.success);
      }),
  );

  it.effect.each([
    // A tool may drop what the code refers to, copy it, or split a pair.
    ['<ph id="1"/> da', "{$name} da"],
    ['<ph id="9" copyOf="1"/><ph id="1" dataRef="d1"/>', "{$name}{$name}"],
    ['<pc id="2">du</pc>', "{#b}du{/b}"],
    ['<mrk id="m" type="term">Hallo</mrk> <![CDATA[<du>]]><!-- x -->', "Hallo <du>"],
    ['a<cp hex="0007"/>b', "a\u0007b"],
    ["100% {sicher}", "100% \\{sicher\\}"],
    ['<ph id="7"/>', "greeting: it has a placeholder, 7, that isn't the source's"],
  ] as const)("reads the target %s", ([text, expected]) =>
    Effect.gen(function* () {
      const read = yield* target(
        file(`<segment id="other">${source}<target>${text}</target></segment>`),
      );
      assert.strictEqual(read, expected);
    }),
  );

  it.effect("reads XLIFF 2.2 and a unit that a tool split into segments", () =>
    Effect.gen(function* () {
      const text = file(
        `<segment><source>Hi.</source><target>Hallo.</target></segment>
         <ignorable><source> </source><target> </target></ignorable>
         <segment><source>Bye.</source><target>Tschüss.</target></segment>`,
        { namespace: "urn:oasis:names:tc:xliff:document:2.2" },
      );
      assert.strictEqual(yield* target(text), "Hallo. Tschüss.");
    }),
  );

  it.effect("says when the metadata is gone", () =>
    Effect.gen(function* () {
      const text = file(`<segment>${source}</segment>`, { metadata: "" });
      assert.include(yield* target(text), "greeting: its metadata is gone");
    }),
  );

  it.effect.each([
    ["<xliff", "it isn't well-formed XML"],
    ['<xliff xmlns="urn:oasis:names:tc:xliff:document:1.2"/>', "it isn't an XLIFF 2 file"],
  ] as const)("refuses %s", ([text, expected]) =>
    Effect.gen(function* () {
      assert.include((yield* Effect.flip(format.read(text))).details, expected);
    }),
  );
});
