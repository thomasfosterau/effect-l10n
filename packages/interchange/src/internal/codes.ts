// A pattern as XLIFF sees it: text, codes, and pairs of codes around more of
// it. Pairs always nest, as `<pc>` must; markup without its other half is a
// code of its own.
import type * as DataModel from "@thomasfosterau/effect-l10n/messageformat/DataModel";
import { PatternMessage } from "@thomasfosterau/effect-l10n/messageformat/DataModel";
import { serialize } from "@thomasfosterau/effect-l10n/messageformat/Serializer";
import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";

export type Code = Exclude<DataModel.Pattern[number], string>;

export type Node =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "code"; readonly code: Code }
  | {
      readonly kind: "pair";
      readonly open: Code;
      readonly close: Code;
      readonly children: ReadonlyArray<Node>;
    };

/** A code as MessageFormat 2 writes it, such as `{$name}`. */
export const codeText = (code: Code): string => serialize(new PatternMessage({ pattern: [code] }));

interface Matching {
  readonly waiting: ReadonlyArray<readonly [name: string, at: number]>;
  readonly closes: HashMap.HashMap<number, number>;
}

const unmatched: Matching = { waiting: [], closes: HashMap.empty() };

/** Where each open markup is closed, for those that are. */
const closesOf = (pattern: DataModel.Pattern): HashMap.HashMap<number, number> =>
  Array.reduce(pattern, unmatched, (matching, part, at): Matching => {
    if (Predicate.isString(part) || part.type !== "markup" || part.kind === "standalone") {
      return matching;
    }
    if (part.kind === "open") {
      return { ...matching, waiting: [...matching.waiting, [part.name, at]] };
    }
    return Option.match(
      Option.filter(Array.last(matching.waiting), ([name]) => name === part.name),
      {
        onNone: () => matching,
        onSome: ([, open]) => ({
          waiting: Array.dropRight(matching.waiting, 1),
          closes: HashMap.set(matching.closes, open, at),
        }),
      },
    );
  }).closes;

const nestFrom = (
  pattern: DataModel.Pattern,
  closes: HashMap.HashMap<number, number>,
  start: number,
  end: number,
): ReadonlyArray<Node> => {
  const part = pattern[start];
  if (start >= end || part === undefined) return [];
  if (Predicate.isString(part)) {
    return [{ kind: "text", text: part }, ...nestFrom(pattern, closes, start + 1, end)];
  }
  const pair = Option.flatMap(HashMap.get(closes, start), (at) => {
    const close = pattern[at];
    return close === undefined || Predicate.isString(close)
      ? Option.none()
      : Option.some({ at, close });
  });
  return Option.match(pair, {
    onNone: () => [{ kind: "code", code: part }, ...nestFrom(pattern, closes, start + 1, end)],
    onSome: ({ at, close }) => [
      {
        kind: "pair",
        open: part,
        close,
        children: nestFrom(pattern, closes, start + 1, at),
      },
      ...nestFrom(pattern, closes, at + 1, end),
    ],
  });
};

export const nest = (pattern: DataModel.Pattern): ReadonlyArray<Node> =>
  nestFrom(pattern, closesOf(pattern), 0, pattern.length);

/** What makes a code in a translation the same as one in its source. */
export const nodeKey = (node: Exclude<Node, { readonly kind: "text" }>): string =>
  node.kind === "code" ? codeText(node.code) : `${codeText(node.open)}${codeText(node.close)}`;

/** Every code in a pattern's nodes, outer ones first, in reading order. */
export const codesIn = (
  nodes: ReadonlyArray<Node>,
): ReadonlyArray<Exclude<Node, { readonly kind: "text" }>> =>
  Array.flatMap(nodes, (node) =>
    node.kind === "text" ? [] : node.kind === "code" ? [node] : [node, ...codesIn(node.children)],
  );
