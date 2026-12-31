import type { Case, Document, Unit } from "@thomasfosterau/effect-l10n/Exchange";
import { ExchangeError } from "@thomasfosterau/effect-l10n/Exchange";
import * as Xml from "@thomasfosterau/effect-xml/Xml";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import { type Code, codesIn, codeText, nest, type Node, nodeKey } from "./codes";
import { coreUri, mda, metaCategory, metadataUri, metaTypes, xlf } from "./namespaces";

export const prefixes = { "": coreUri, mda: metadataUri };

type Coded = Exclude<Node, { readonly kind: "text" }>;

/** Each code in a text, in the order of `codesIn`, with its ID. */
type Ids = ReadonlyArray<string>;

interface Numbering {
  readonly next: number;
  readonly unused: ReadonlyArray<readonly [key: string, id: string]>;
}

/**
 * A translation's codes have the IDs of the same codes in its source, and
 * new ones where the source has no such code.
 */
const targetIds = (codes: ReadonlyArray<Coded>, start: Numbering): readonly [Numbering, Ids] =>
  Array.mapAccum(codes, start, (numbering, code) => {
    const key = nodeKey(code);
    return Option.match(
      Array.findFirstIndex(numbering.unused, ([each]) => each === key),
      {
        onNone: () => [{ ...numbering, next: numbering.next + 1 }, `${numbering.next}`] as const,
        onSome: (at) =>
          [
            { ...numbering, unused: Array.remove(numbering.unused, at) },
            Option.getOrElse(
              Option.map(Array.get(numbering.unused, at), ([, id]) => id),
              () => `${numbering.next}`,
            ),
          ] as const,
      },
    );
  });

interface Numbered {
  readonly one: Case;
  readonly source: ReadonlyArray<Node>;
  readonly sourceIds: Ids;
  readonly target: Option.Option<{ readonly nodes: ReadonlyArray<Node>; readonly ids: Ids }>;
}

/** A unit's cases with an ID for each code, which no other code in the unit has. */
const numbered = (cases: ReadonlyArray<Case>): ReadonlyArray<Numbered> =>
  Array.mapAccum(cases, 1, (next, one) => {
    const source = nest(one.source);
    const codes = codesIn(source);
    const sourceIds = Array.map(codes, (_, at) => `${next + at}`);
    const start: Numbering = {
      next: next + codes.length,
      unused: Array.zipWith(codes, sourceIds, (code, id) => [nodeKey(code), id] as const),
    };
    return Option.match(one.target, {
      onNone: (): readonly [number, Numbered] => [
        start.next,
        { one, source, sourceIds, target: Option.none() },
      ],
      onSome: (pattern) => {
        const nodes = nest(pattern);
        const [after, ids] = targetIds(codesIn(nodes), start);
        return [
          after.next,
          { one, source, sourceIds, target: Option.some({ nodes, ids }) },
        ] as const;
      },
    });
  })[1];

const textsOf = (nodes: ReadonlyArray<Node>): ReadonlyArray<string> =>
  Array.flatMap(codesIn(nodes), (node) =>
    node.kind === "code" ? [codeText(node.code)] : [codeText(node.open), codeText(node.close)],
  );

/** What a code shows as: its variable or markup's name, without options. */
const display = (code: Code): string =>
  code.type === "markup"
    ? code.kind === "close"
      ? `{/${code.name}}`
      : `{#${code.name}}`
    : "arg" in code && code.arg.type === "variable"
      ? `{$${code.arg.name}}`
      : codeText(code);

const codeElement = (code: Code, id: string, dataRef: string): Xml.XmlElement => {
  const attributes = [
    Xml.attr("id", id),
    Xml.attr("dataRef", dataRef),
    Xml.attr("disp", display(code)),
  ];
  return code.type !== "markup" || code.kind === "standalone"
    ? Xml.element(xlf("ph"), attributes)
    : Xml.element(xlf(code.kind === "open" ? "sc" : "ec"), [
        ...attributes,
        Xml.attr("isolated", "yes"),
      ]);
};

/** A pattern's nodes as inline elements, and the IDs its codes didn't use. */
const inline = (
  nodes: ReadonlyArray<Node>,
  ids: Ids,
  dataRef: (code: Code) => string,
): ReadonlyArray<Xml.XmlNode> =>
  Array.mapAccum(nodes, ids, (left, node): readonly [Ids, Xml.XmlNode] => {
    if (node.kind === "text") return [left, Xml.text(node.text)];
    const id = Option.getOrElse(Array.head(left), () => "0");
    const rest = Array.drop(left, 1);
    if (node.kind === "code") return [rest, codeElement(node.code, id, dataRef(node.code))];
    return [
      Array.drop(rest, codesIn(node.children).length),
      Xml.element(
        xlf("pc"),
        [
          Xml.attr("id", id),
          Xml.attr("dataRefStart", dataRef(node.open)),
          Xml.attr("dataRefEnd", dataRef(node.close)),
          Xml.attr("dispStart", display(node.open)),
          Xml.attr("dispEnd", display(node.close)),
        ],
        inline(node.children, rest, dataRef),
      ),
    ];
  })[1];

/** Its spaces are the text's, not layout. */
const preserve = Xml.attr(Xml.Ns.xml("space"), "preserve");

const optional = (elements: ReadonlyArray<Xml.XmlElement>, name: string) =>
  Array.isReadonlyArrayEmpty(elements) ? [] : [Xml.element(xlf(name), [], elements)];

const meta = (type: string, value: string): Xml.XmlElement =>
  Xml.element(mda("meta"), [Xml.attr("type", type)], [Xml.text(value)]);

const metadata = (unit: Unit): Xml.XmlElement => {
  return Xml.element(
    mda("metadata"),
    [],
    [
      Xml.element(
        mda("metaGroup"),
        [Xml.attr("category", metaCategory)],
        [
          meta(metaTypes.source, unit.source),
          meta(metaTypes.structure, unit.structure),
          ...(unit.isStale ? [meta(metaTypes.stale, "yes")] : []),
        ],
      ),
    ],
  );
};

const unitElement = (unit: Unit): Xml.XmlElement => {
  const cases = numbered(unit.cases);
  const data = Array.dedupe(
    Array.flatMap(cases, ({ source, target }) => [
      ...textsOf(source),
      ...Option.match(target, { onNone: () => [], onSome: ({ nodes }) => textsOf(nodes) }),
    ]),
  );
  const dataRef = (code: Code): string =>
    `d${
      Option.getOrElse(
        Array.findFirstIndex(data, (text) => text === codeText(code)),
        () => 0,
      ) + 1
    }`;
  return Xml.element(
    xlf("unit"),
    [
      Xml.attr("id", unit.id),
      Xml.attr("name", unit.id),
      // A variant is one segment, whose ID is all that says which.
      Xml.attr("canResegment", "no"),
    ],
    [
      metadata(unit),
      ...optional(
        Array.map(unit.notes, ({ category, text }) =>
          Xml.element(xlf("note"), [Xml.attr("category", category)], [Xml.text(text)]),
        ),
        "notes",
      ),
      ...optional(
        Array.map(data, (text, at) =>
          Xml.element(xlf("data"), [Xml.attr("id", `d${at + 1}`)], [Xml.text(text)]),
        ),
        "originalData",
      ),
      ...Array.map(cases, ({ one, source, sourceIds, target }) =>
        Xml.element(
          xlf("segment"),
          [
            Xml.attr("id", one.id),
            // No state is `initial`. Writing that would look like a tool's.
            ...Array.map(
              Array.filter(Option.toArray(one.state), (state) => state !== "new"),
              (state) => Xml.attr("state", state),
            ),
          ],
          [
            Xml.element(xlf("source"), [preserve], inline(source, sourceIds, dataRef)),
            ...Array.map(Option.toArray(target), ({ nodes, ids }) =>
              Xml.element(xlf("target"), [preserve], inline(nodes, ids, dataRef)),
            ),
          ],
        ),
      ),
    ],
  );
};

/** Whether XML 1.0 can hold a character: not most control characters, or unpaired surrogates. */
const isWritable = (char: string): boolean => {
  const point = char.codePointAt(0) ?? 0;
  return (
    char === "\t" ||
    char === "\n" ||
    char === "\r" ||
    (point >= 0x20 && point <= 0xd7ff) ||
    (point >= 0xe000 && point <= 0xfffd) ||
    point >= 0x10000
  );
};

const checkUnit = (unit: Unit): Effect.Effect<void, ExchangeError> => {
  const texts = [
    unit.source,
    ...Array.map(unit.notes, ({ text }) => text),
    ...Array.flatMap(unit.cases, ({ source, target }) =>
      Array.map([...source, ...Option.getOrElse(target, () => [])], (part) =>
        Predicate.isString(part) ? part : codeText(part),
      ),
    ),
  ];
  return Array.some(texts, (text) => !Array.every(Array.fromIterable(text), isWritable))
    ? Effect.fail(
        new ExchangeError({
          details: `${unit.id}: it has a character that XML can't hold`,
        }),
      )
    : Effect.void;
};

export const elementOf = (document: Document): Effect.Effect<Xml.XmlElement, ExchangeError> =>
  Array.isReadonlyArrayEmpty(document.units)
    ? Effect.fail(new ExchangeError({ details: "there are no messages to translate" }))
    : Effect.as(
        Effect.forEach(document.units, checkUnit, { discard: true, concurrency: 1 }),
        Xml.element(
          xlf("xliff"),
          [
            Xml.attr("version", "2.0"),
            Xml.attr("srcLang", document.sourceLocale),
            Xml.attr("trgLang", document.locale),
          ],
          [
            Xml.element(
              xlf("file"),
              [Xml.attr("id", "messages")],
              Array.map(document.units, unitElement),
            ),
          ],
        ),
      );
