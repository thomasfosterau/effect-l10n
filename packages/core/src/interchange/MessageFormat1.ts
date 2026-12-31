/**
 * ICU MessageFormat 1 to MessageFormat 2, for a project that moves from
 * formatjs, i18next's ICU plugin, Java or another library that uses it.
 *
 * @since 0.3.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as DataModel from "../messageformat/DataModel";
import { type Choice, type Node, parse } from "./internal/icu";
import {
  append as appendPart,
  call,
  freeName,
  isName,
  literal,
  nameOf,
  type Part,
  reference,
  variable,
} from "./internal/model";
import { functionOf } from "./internal/styles";
import { MessageFormat1Error, UnsupportedFeature } from "./MessageFormat1Error";

/**
 * How to read a message.
 *
 * @category models
 * @since 0.3.0
 */
export interface Options {
  /**
   * Whether `<b>…</b>` is a tag, which becomes the markup `{#b}…{/b}`, or
   * text; true by default, as in formatjs.
   */
  readonly tags?: boolean;
}

/**
 * Something the converted message does differently.
 *
 * @category models
 * @since 0.3.0
 */
export interface Warning {
  /** Where in the source it is. */
  readonly offset: number;
  readonly message: string;
}

/**
 * A converted message, and how it differs from its source, if it does.
 *
 * @category models
 * @since 0.3.0
 */
export interface Converted {
  readonly message: DataModel.Message;
  readonly warnings: ReadonlyArray<Warning>;
}

type Parsed<A> = Result.Result<A, MessageFormat1Error>;

const unsupported = (offset: number, feature: string): Parsed<never> =>
  Result.fail(new MessageFormat1Error({ reason: new UnsupportedFeature({ offset, feature }) }));

/** Every node, the ones inside others included. */
const descendants = (nodes: ReadonlyArray<Node>): ReadonlyArray<Node> =>
  Array.flatMap(nodes, (node) => {
    if (node.type === "tag") return [node, ...descendants(node.nodes)];
    if (node.type !== "choice") return [node];
    return [node, ...Array.flatMap(node.cases, (option) => descendants(option.nodes))];
  });

const renamed = (nodes: ReadonlyArray<Node>): ReadonlyArray<Warning> =>
  Array.flatMap(nodes, (node) =>
    "name" in node && nameOf(node.name) !== node.name
      ? [{ offset: node.offset, message: `\`${node.name}\` is now \`${nameOf(node.name)}\`` }]
      : [],
  );

/**
 * A selector: a variable, and the keys its cases have. Choices with the same
 * argument and keys always pick the same case, so they share one.
 */
interface Selector {
  readonly id: string;
  readonly choice: Choice;
}

const idOf = (choice: Choice): string =>
  Array.join(
    [
      choice.kind,
      String(choice.subtract),
      choice.name,
      ...Array.map(choice.cases, ({ key }) => key),
    ],
    " ",
  );

const selectorsOf = (nodes: ReadonlyArray<Node>): ReadonlyArray<Selector> =>
  Array.dedupeWith(
    Array.flatMap(nodes, (node) =>
      node.type === "choice" ? [{ id: idOf(node), choice: node }] : [],
    ),
    (left, right) => left.id === right.id,
  );

/** What the selectors declare, and the variable each selects on. */
interface Declared {
  readonly declarations: ReadonlyArray<DataModel.Declaration>;
  readonly variables: Record.ReadonlyRecord<string, string>;
  readonly taken: ReadonlyArray<string>;
}

const functions = {
  plural: { name: "number", options: {} },
  selectordinal: { name: "number", options: { select: "ordinal" } },
  select: { name: "string", options: {} },
} as const;

/**
 * Declares a selector's variable. The argument itself is annotated when that
 * can't change how another selector reads it.
 */
const declare = (
  declared: Declared,
  { id, choice }: Selector,
  selectors: ReadonlyArray<Selector>,
): Declared => {
  const { declarations, variables, taken } = declared;
  const name = nameOf(choice.name);
  const { name: fn, options } = functions[choice.kind];
  const isInput = Array.some(
    declarations,
    (declaration) => declaration.type === "input" && declaration.name === name,
  );
  const alone = Array.filter(selectors, (other) => other.choice.name === choice.name).length === 1;
  if (choice.subtract === 0 && !isInput && (choice.kind === "plural" || alone)) {
    return {
      declarations: [
        ...declarations,
        new DataModel.InputDeclaration({ value: call(name, fn, options) }),
      ],
      variables: { ...variables, [id]: name },
      taken,
    };
  }
  const local = (from: string, to: string, expression: DataModel.VariableExpression): Declared => ({
    declarations: [
      ...declarations,
      new DataModel.LocalDeclaration({ name: to, value: expression }),
    ],
    variables: { ...variables, [id]: to },
    taken: [...taken, from, to],
  });
  if (choice.subtract === 0) {
    const to = freeName(taken, `${name}_${choice.kind}`);
    return local(name, to, call(name, fn, options));
  }
  const to = freeName(taken, `${name}_offset`);
  const amount =
    choice.subtract > 0 ? { subtract: String(choice.subtract) } : { add: String(-choice.subtract) };
  const offset = local(name, to, call(name, "offset", amount));
  if (choice.kind === "plural") return offset;
  const ordinal = freeName(offset.taken, `${name}_ordinal`);
  return {
    declarations: [
      ...offset.declarations,
      new DataModel.LocalDeclaration({ name: ordinal, value: call(to, fn, options) }),
    ],
    variables: { ...variables, [id]: ordinal },
    taken: [...offset.taken, ordinal],
  };
};

/** One way through the message's choices: the case each picks, and the pattern so far. */
interface Path {
  readonly keys: Record.ReadonlyRecord<string, string>;
  readonly pattern: ReadonlyArray<Part>;
}

const append = (path: Path, part: Part): Path => ({
  ...path,
  pattern: appendPart(path.pattern, part),
});

/** The paths that go on from one into a choice, a new one for each case it can still pick. */
const split = (
  path: Path,
  choice: Choice,
  into: (paths: ReadonlyArray<Path>, node: Node) => ReadonlyArray<Path>,
): ReadonlyArray<Path> => {
  const id = idOf(choice);
  const picked = Record.get(path.keys, id);
  return Array.flatMap(choice.cases, ({ key, nodes }) =>
    Option.exists(picked, (other) => other !== key)
      ? []
      : Array.reduce(nodes, [{ ...path, keys: { ...path.keys, [id]: key } }], into),
  );
};

/** Follows a node from every path; `number` is the variable that `#` stands for. */
const follow =
  (variables: Record.ReadonlyRecord<string, string>, number: string) =>
  (paths: ReadonlyArray<Path>, node: Node): ReadonlyArray<Path> => {
    const add = (part: Part) => Array.map(paths, (path) => append(path, part));
    return Match.value(node).pipe(
      Match.discriminatorsExhaustive("type")({
        text: ({ value }) => add(value),
        hash: () => add(reference(number)),
        argument: ({ name }) => add(reference(nameOf(name))),
        format: ({ name, kind, style }) =>
          add(
            Option.match(functionOf(kind, style), {
              onNone: () => reference(nameOf(name)),
              onSome: (found) => call(nameOf(name), found.name, found.options),
            }),
          ),
        tag: ({ name, nodes }) => {
          const markup = (kind: "open" | "close") =>
            new DataModel.Markup({ kind, name: nameOf(name) });
          return Array.map(
            Array.reduce(nodes, add(markup("open")), follow(variables, number)),
            (path) => append(path, markup("close")),
          );
        },
        choice: (choice) => {
          const own = Option.getOrElse(Record.get(variables, idOf(choice)), () => number);
          return Array.flatMap(paths, (path) => split(path, choice, follow(variables, own)));
        },
      }),
    );
  };

/** How many paths a message has, or more where its choices share a selector. */
const pathCount = (nodes: ReadonlyArray<Node>): number =>
  Array.reduce(nodes, 1, (count, node) => {
    if (node.type === "tag") return count * pathCount(node.nodes);
    if (node.type !== "choice") return count;
    return count * Array.reduce(node.cases, 0, (sum, option) => sum + pathCount(option.nodes));
  });

const mostPaths = 1000;

/** A case's key as a variant's: an exact number is compared after the offset. */
const keyOf = ({ choice, id }: Selector, path: Path): DataModel.Key => {
  const key = Option.getOrElse(Record.get(path.keys, id), () => "other");
  if (key === "other") return new DataModel.CatchallKey({});
  return literal(
    choice.kind !== "select" && key.startsWith("=")
      ? String(Number(key.slice(1)) - choice.subtract)
      : key,
  );
};

/** `:offset` takes at most two digits. */
const mostOffset = 99;

/** What in a node has no equivalent, if anything. */
const unsupportedIn = (node: Node): Option.Option<string> => {
  if ("name" in node && !isName(nameOf(node.name))) return Option.some(`the name \`${node.name}\``);
  if (node.type === "choice" && Math.abs(node.subtract) > mostOffset) {
    return Option.some(`an offset over ${mostOffset}`);
  }
  return node.type === "format" && Option.isNone(functionOf(node.kind, node.style))
    ? Option.some(`the ${node.kind} style \`${node.style}\``)
    : Option.none();
};

/** Fails on the first node without an equivalent. */
const checkSupported = (nodes: ReadonlyArray<Node>): Parsed<void> =>
  Option.match(
    Array.findFirst(nodes, (node) =>
      Option.map(unsupportedIn(node), (feature) => ({
        feature,
        offset: "offset" in node ? node.offset : 0,
      })),
    ),
    {
      onNone: () => Result.succeed(undefined),
      onSome: ({ feature, offset }) => unsupported(offset, feature),
    },
  );

/** Where a style's output differs. */
const restyled = (nodes: ReadonlyArray<Node>): ReadonlyArray<Warning> =>
  Array.flatMap(nodes, (node) => {
    if (node.type !== "format") return [];
    const differs = Option.flatMapNullishOr(
      functionOf(node.kind, node.style),
      (style) => style.differs,
    );
    return Array.map(Option.toArray(differs), (how) => ({
      offset: node.offset,
      message: `The ${node.kind} style \`${node.style}\` differs: ${how}`,
    }));
  });

/**
 * Converts a message, as a `Result`. Every combination of its plurals' and
 * selects' cases becomes a variant with its whole text.
 *
 * @category converting
 * @since 0.3.0
 */
export const convertResult = (source: string, options?: Options): Parsed<Converted> =>
  Result.gen(function* () {
    const nodes = yield* parse(source, options?.tags ?? true);
    const all = descendants(nodes);
    yield* checkSupported(all);
    if (pathCount(nodes) > mostPaths) {
      return yield* unsupported(0, `more than ${mostPaths} combinations of cases`);
    }

    const selectors = selectorsOf(all);
    const initial: Declared = {
      declarations: [],
      variables: {},
      taken: Array.flatMap(all, (node) => ("name" in node ? [nameOf(node.name)] : [])),
    };
    const { declarations, variables } = Array.reduce(selectors, initial, (declared, selector) =>
      declare(declared, selector, selectors),
    );
    const paths = Array.reduce(
      nodes,
      Array.of<Path>({ keys: {}, pattern: [] }),
      follow(variables, ""),
    );
    const message = Array.match(selectors, {
      onEmpty: () =>
        new DataModel.PatternMessage({
          pattern: Array.flatMap(paths, (path) => path.pattern),
        }),
      onNonEmpty: (some) =>
        Array.match(paths, {
          onEmpty: () => new DataModel.PatternMessage({ pattern: [] }),
          onNonEmpty: (found) =>
            new DataModel.SelectMessage({
              declarations,
              selectors: Array.map(some, ({ id, choice }) =>
                variable(Option.getOrElse(Record.get(variables, id), () => nameOf(choice.name))),
              ),
              variants: Array.map(
                found,
                (path) =>
                  new DataModel.Variant({
                    keys: Array.map(some, (selector) => keyOf(selector, path)),
                    value: path.pattern,
                  }),
              ),
            }),
        }),
    });
    return { message, warnings: [...renamed(all), ...restyled(all)] };
  });

/**
 * Converts a message. Every combination of its plurals' and selects' cases
 * becomes a variant with its whole text.
 *
 * @category converting
 * @since 0.3.0
 */
export const convert = (
  source: string,
  options?: Options,
): Effect.Effect<Converted, MessageFormat1Error> =>
  Effect.fromResult(convertResult(source, options));
