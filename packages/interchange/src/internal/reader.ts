import {
  type Case,
  ExchangeError,
  type Problem,
  type Progress,
  type Reading,
  type Unit,
} from "@thomasfosterau/effect-l10n/Exchange";
import type { Pattern } from "@thomasfosterau/effect-l10n/messageformat/DataModel";
import { parseResult } from "@thomasfosterau/effect-l10n/messageformat/Parser";
import type * as Xml from "@thomasfosterau/effect-xml/Xml";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import type { Code } from "./codes";
import { metaCategory, metaTypes } from "./namespaces";

// XLIFF 2.0 and 2.1 share a namespace and 2.2 has its own, with the same
// elements, so they are told apart by their prefix.
const coreNamespace = "urn:oasis:names:tc:xliff:document:2.";
const metadataNamespace = "urn:oasis:names:tc:xliff:metadata:2.";

const isIn = (element: Xml.XmlElement, namespace: string, local: string): boolean =>
  element.name.local === local &&
  Option.exists(element.name.namespace, (uri) => uri.startsWith(namespace));

const children = (element: Xml.XmlElement, ...names: ReadonlyArray<string>) =>
  Array.filter(element.elements, (child) =>
    Array.some(names, (name) => isIn(child, coreNamespace, name)),
  );

const child = (element: Xml.XmlElement, name: string): Option.Option<Xml.XmlElement> =>
  Array.head(children(element, name));

/** The units in a file or group, and those in its groups. */
const unitsIn = (element: Xml.XmlElement): ReadonlyArray<Xml.XmlElement> =>
  Array.flatMap(children(element, "unit", "group"), (each) =>
    each.name.local === "unit" ? [each] : unitsIn(each),
  );

/** `<cp>` stands for a character XML can't hold. */
const codePoint = (element: Xml.XmlElement): string =>
  Option.match(
    Option.filter(
      Option.map(element.attribute("hex"), (hex) => Number.parseInt(hex, 16)),
      (point) => point > 0 && point <= 0x10ffff,
    ),
    { onNone: () => "", onSome: (point) => String.fromCodePoint(point) },
  );

const textOf = (element: Xml.XmlElement): string =>
  Array.join(
    Array.map(element.children, (node) =>
      Match.value(node).pipe(
        Match.tags({
          XmlText: ({ data }) => data,
          XmlCData: ({ data }) => data,
          XmlElement: (inner) => (isIn(inner, coreNamespace, "cp") ? codePoint(inner) : ""),
        }),
        Match.orElse(() => ""),
      ),
    ),
    "",
  );

/** A unit's codes: MessageFormat 2 text by data ID, and by source code ID and side. */
interface Codes {
  readonly data: HashMap.HashMap<string, string>;
  readonly source: HashMap.HashMap<string, string>;
}

const inlineCodes = ["ph", "sc", "ec", "pc"];

const codesIn = (element: Xml.XmlElement): ReadonlyArray<Xml.XmlElement> =>
  Array.flatMap(element.elements, (each) =>
    Array.some(inlineCodes, (name) => isIn(each, coreNamespace, name))
      ? [each, ...codesIn(each)]
      : codesIn(each),
  );

type Side = "" | "Start" | "End";

const sidesOf = (element: Xml.XmlElement): ReadonlyArray<Side> =>
  element.name.local === "pc" ? ["Start", "End"] : [""];

/** `<ec>` may name its `<sc>` rather than have an ID. */
const idOf = (element: Xml.XmlElement): Option.Option<string> =>
  Option.orElse(element.attribute("id"), () => element.attribute("startRef"));

const sourceKey = (element: Xml.XmlElement, id: string, side: Side): string =>
  `${element.name.local}${side} ${id}`;

const codesOf = (unit: Xml.XmlElement, segments: ReadonlyArray<Xml.XmlElement>): Codes => {
  const data = HashMap.fromIterable(
    Array.flatMap(children(unit, "originalData"), (all) =>
      Array.filterMap(children(all, "data"), (one) =>
        Result.fromOption(
          Option.map(one.attribute("id"), (id) => [id, textOf(one)] as const),
          () => one,
        ),
      ),
    ),
  );
  const inSource = Array.flatMap(segments, (segment) =>
    Array.flatMap(children(segment, "source"), codesIn),
  );
  return {
    data,
    source: HashMap.fromIterable(
      Array.flatMap(inSource, (element) =>
        Array.filterMap(sidesOf(element), (side) =>
          Result.fromOption(
            Option.zipWith(
              idOf(element),
              Option.flatMap(element.attribute(`dataRef${side}`), (ref) => HashMap.get(data, ref)),
              (id, text) => [sourceKey(element, id, side), text] as const,
            ),
            () => side,
          ),
        ),
      ),
    ),
  };
};

const parseCode = (text: string): Option.Option<Code> =>
  Option.flatMap(Result.getSuccess(parseResult(text)), (message) => {
    const [part, ...others] = message.type === "message" ? message.pattern : [];
    return part === undefined || Predicate.isString(part) || Array.isReadonlyArrayNonEmpty(others)
      ? Option.none()
      : Option.some(part);
  });

/**
 * What a code stands for: its own data, or, as some tools drop that from a
 * translation, the data of the source's code with its ID or that it copies.
 */
const resolve = (
  codes: Codes,
  element: Xml.XmlElement,
  side: Side,
): Result.Result<Code, string> => {
  const named = (name: string) =>
    Option.flatMap(element.attribute(name), (id) =>
      HashMap.get(codes.source, sourceKey(element, id, side)),
    );
  return Result.fromOption(
    element.attribute(`dataRef${side}`).pipe(
      Option.flatMap((ref) => HashMap.get(codes.data, ref)),
      Option.orElse(() => named("copyOf")),
      Option.orElse(() => named("id")),
      Option.orElse(() => named("startRef")),
      Option.flatMap(parseCode),
    ),
    () =>
      `it has a placeholder, ${Option.getOrElse(idOf(element), () => "without an ID")}, that isn't the source's`,
  );
};

const elementPattern = (codes: Codes, element: Xml.XmlElement): Result.Result<Pattern, string> => {
  if (isIn(element, coreNamespace, "cp")) return Result.succeed([codePoint(element)]);
  if (isIn(element, coreNamespace, "pc")) {
    return Result.map(
      Result.all([
        resolve(codes, element, "Start"),
        patternOf(codes, element),
        resolve(codes, element, "End"),
      ]),
      ([open, inner, close]) => [open, ...inner, close],
    );
  }
  return Array.some(inlineCodes, (name) => isIn(element, coreNamespace, name))
    ? Result.map(resolve(codes, element, ""), (code) => [code])
    : patternOf(codes, element);
};

/** Text and codes in order, with annotations dropped and adjacent text joined. */
const patternOf = (codes: Codes, element: Xml.XmlElement): Result.Result<Pattern, string> =>
  Result.map(
    Result.all(
      Array.map(element.children, (node) =>
        Match.value(node).pipe(
          Match.withReturnType<Result.Result<Pattern, string>>(),
          Match.tags({
            XmlText: ({ data }) => Result.succeed([data]),
            XmlCData: ({ data }) => Result.succeed([data]),
            XmlElement: (inner) => elementPattern(codes, inner),
          }),
          Match.orElse(() => Result.succeed([])),
        ),
      ),
    ),
    (parts) => merged(Array.flatten(parts)),
  );

const merged = (pattern: Pattern): Pattern =>
  Array.reduce(pattern, Array.empty<Pattern[number]>(), (parts, part) => {
    if (part === "") return parts;
    const last = parts.at(-1);
    return Predicate.isString(part) && Predicate.isString(last)
      ? [...parts.slice(0, -1), last + part]
      : [...parts, part];
  });

const stateOf = (segment: Xml.XmlElement): Option.Option<Progress> =>
  Option.flatMap(segment.attribute("state"), (state) =>
    Match.value(state).pipe(
      Match.when("initial", () => Option.some("new" as const)),
      Match.whenOr("translated", "reviewed", "final", (known) => Option.some(known)),
      Match.orElse(() => Option.none()),
    ),
  );

const within = (elements: ReadonlyArray<Xml.XmlElement>, local: string) =>
  Array.filter(
    Array.flatMap(elements, (element) => element.elements),
    (each) => isIn(each, metadataNamespace, local),
  );

/** A value this library left in a unit's metadata. */
const metaOf = (unit: Xml.XmlElement, type: string): Option.Option<string> => {
  const groups = Array.filter(within(within([unit], "metadata"), "metaGroup"), (group) =>
    Option.contains(group.attribute("category"), metaCategory),
  );
  return Option.map(
    Array.findFirst(within(groups, "meta"), (meta) =>
      Option.contains(meta.attribute("type"), type),
    ),
    textOf,
  );
};

const readUnit = (unit: Xml.XmlElement): Result.Result<Unit, Problem> => {
  const id = Option.getOrElse(unit.attribute("id"), () => "?");
  const segments = children(unit, "segment", "ignorable");
  const codes = codesOf(unit, segments);
  const required = (type: string) =>
    Result.fromOption(
      metaOf(unit, type),
      () => "its metadata is gone, so what it was translated from isn't known",
    );
  return Result.mapError(
    Result.gen(function* () {
      const source = yield* required(metaTypes.source);
      const structure = yield* required(metaTypes.structure);
      const cases = yield* Result.all(
        Array.map(segments, (segment) =>
          Result.map(
            Result.all([
              Option.match(child(segment, "source"), {
                onNone: () => Result.succeed<Pattern>([]),
                onSome: (element) => patternOf(codes, element),
              }),
              Option.match(child(segment, "target"), {
                onNone: () => Result.succeed(Option.none<Pattern>()),
                onSome: (element) => Result.map(patternOf(codes, element), Option.some),
              }),
            ]),
            ([from, target]): Case => ({
              id: Option.getOrElse(segment.attribute("id"), () => "other"),
              source: from,
              target,
              state: stateOf(segment),
            }),
          ),
        ),
      );

      return {
        id,
        source,
        structure,
        isStale: Option.isSome(metaOf(unit, metaTypes.stale)),
        notes: [],
        cases,
      };
    }),
    (details) => ({ id, details }),
  );
};

/** What a parsed XLIFF 2 file holds. */
export const documentOf = (root: Xml.XmlElement): Effect.Effect<Reading, ExchangeError> => {
  if (!isIn(root, coreNamespace, "xliff")) {
    return Effect.fail(new ExchangeError({ details: "it isn't an XLIFF 2 file" }));
  }
  const [units, problems] = Array.partition(
    Array.flatMap(children(root, "file"), unitsIn),
    readUnit,
  );
  return Effect.succeed({
    sourceLocale: Option.getOrElse(root.attribute("srcLang"), () => ""),
    locale: Option.getOrElse(root.attribute("trgLang"), () => ""),
    units,
    problems,
  });
};
