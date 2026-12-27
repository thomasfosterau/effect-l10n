/**
 * ICU MessageFormat 1 to MessageFormat 2, for a project that moves from
 * formatjs, i18next's ICU plugin, Java or another library that uses it.
 *
 * @since 0.3.0
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as DataModel from "../messageformat/DataModel";
import { type Choice, type Node, parse } from "./internal/icu";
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
type Part = DataModel.Pattern[number];

const unsupported = (offset: number, feature: string): Parsed<never> =>
  Result.fail(new MessageFormat1Error({ reason: new UnsupportedFeature({ offset, feature }) }));

/** Every node, the ones inside others included. */
const descendants = (nodes: ReadonlyArray<Node>): ReadonlyArray<Node> =>
  Arr.flatMap(nodes, (node) => {
    if (node.type === "tag") return [node, ...descendants(node.nodes)];
    if (node.type !== "choice") return [node];
    return [node, ...Arr.flatMap(node.cases, (option) => descendants(option.nodes))];
  });

const isName = (name: string): boolean => Schema.is(DataModel.Name)(name);

/** An argument's or tag's name in MessageFormat 2, where one can't start with a digit. */
const nameOf = (name: string): string => (isName(name) ? name : `_${name}`);

const renamed = (nodes: ReadonlyArray<Node>): ReadonlyArray<Warning> =>
  Arr.flatMap(nodes, (node) =>
    "name" in node && nameOf(node.name) !== node.name
      ? [{ offset: node.offset, message: `\`${node.name}\` is now \`${nameOf(node.name)}\`` }]
      : [],
  );

const literal = (value: string) => new DataModel.Literal({ value });
const variable = (name: string) => new DataModel.VariableRef({ name });
const reference = (name: string) => new DataModel.VariableExpression({ arg: variable(name) });

const call = (name: string, fn: string, options: R.ReadonlyRecord<string, string> = {}) =>
  new DataModel.VariableExpression({
    arg: variable(name),
    function: new DataModel.FunctionRef({ name: fn, options: R.map(options, literal) }),
  });

/**
 * A selector: a variable, and the keys its cases have. Choices with the same
 * argument and keys always pick the same case, so they share one.
 */
interface Selector {
  readonly id: string;
  readonly choice: Choice;
}

const idOf = (choice: Choice): string =>
  Arr.join(
    [choice.kind, String(choice.subtract), choice.name, ...Arr.map(choice.cases, ({ key }) => key)],
    " ",
  );

const selectorsOf = (nodes: ReadonlyArray<Node>): ReadonlyArray<Selector> =>
  Arr.dedupeWith(
    Arr.flatMap(nodes, (node) =>
      node.type === "choice" ? [{ id: idOf(node), choice: node }] : [],
    ),
    (a, b) => a.id === b.id,
  );

/** What the selectors declare, and the variable each selects on. */
interface Declared {
  readonly declarations: ReadonlyArray<DataModel.Declaration>;
  readonly variables: R.ReadonlyRecord<string, string>;
  readonly taken: ReadonlyArray<string>;
}

const freeName = (taken: ReadonlyArray<string>, name: string): string =>
  Arr.contains(taken, name) ? freeName(taken, `${name}_`) : name;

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
  const isInput = Arr.some(
    declarations,
    (declaration) => declaration.type === "input" && declaration.name === name,
  );
  const alone = Arr.filter(selectors, (other) => other.choice.name === choice.name).length === 1;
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
  readonly keys: R.ReadonlyRecord<string, string>;
  readonly pattern: ReadonlyArray<Part>;
}

const append = (path: Path, part: Part): Path => {
  const last = path.pattern.at(-1);
  return {
    ...path,
    pattern:
      P.isString(part) && P.isString(last)
        ? [...path.pattern.slice(0, -1), `${last}${part}`]
        : [...path.pattern, part],
  };
};

/** The paths that go on from one into a choice, a new one for each case it can still pick. */
const split = (
  path: Path,
  choice: Choice,
  into: (paths: ReadonlyArray<Path>, node: Node) => ReadonlyArray<Path>,
): ReadonlyArray<Path> => {
  const id = idOf(choice);
  const picked = R.get(path.keys, id);
  return Arr.flatMap(choice.cases, ({ key, nodes }) =>
    Option.exists(picked, (other) => other !== key)
      ? []
      : Arr.reduce(nodes, [{ ...path, keys: { ...path.keys, [id]: key } }], into),
  );
};

/** Follows a node from every path; `number` is the variable that `#` stands for. */
const follow =
  (variables: R.ReadonlyRecord<string, string>, number: string) =>
  (paths: ReadonlyArray<Path>, node: Node): ReadonlyArray<Path> => {
    const add = (part: Part) => Arr.map(paths, (path) => append(path, part));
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
          return Arr.map(
            Arr.reduce(nodes, add(markup("open")), follow(variables, number)),
            (path) => append(path, markup("close")),
          );
        },
        choice: (choice) => {
          const own = Option.getOrElse(R.get(variables, idOf(choice)), () => number);
          return Arr.flatMap(paths, (path) => split(path, choice, follow(variables, own)));
        },
      }),
    );
  };

/** How many paths a message has, or more where its choices share a selector. */
const pathCount = (nodes: ReadonlyArray<Node>): number =>
  Arr.reduce(nodes, 1, (count, node) => {
    if (node.type === "tag") return count * pathCount(node.nodes);
    if (node.type !== "choice") return count;
    return count * Arr.reduce(node.cases, 0, (sum, option) => sum + pathCount(option.nodes));
  });

const mostPaths = 1000;

/** A case's key as a variant's: an exact number is compared after the offset. */
const keyOf = ({ choice, id }: Selector, path: Path): DataModel.Key => {
  const key = Option.getOrElse(R.get(path.keys, id), () => "other");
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
    Arr.findFirst(nodes, (node) =>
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
  Arr.flatMap(nodes, (node) => {
    if (node.type !== "format") return [];
    const differs = Option.flatMapNullishOr(
      functionOf(node.kind, node.style),
      (style) => style.differs,
    );
    return Arr.map(Option.toArray(differs), (how) => ({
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
      taken: Arr.flatMap(all, (node) => ("name" in node ? [nameOf(node.name)] : [])),
    };
    const { declarations, variables } = Arr.reduce(selectors, initial, (declared, selector) =>
      declare(declared, selector, selectors),
    );
    const paths = Arr.reduce(nodes, Arr.of<Path>({ keys: {}, pattern: [] }), follow(variables, ""));
    const message = Arr.match(selectors, {
      onEmpty: () =>
        new DataModel.PatternMessage({
          pattern: Arr.flatMap(paths, (path) => path.pattern),
        }),
      onNonEmpty: (some) =>
        Arr.match(paths, {
          onEmpty: () => new DataModel.PatternMessage({ pattern: [] }),
          onNonEmpty: (found) =>
            new DataModel.SelectMessage({
              declarations,
              selectors: Arr.map(some, ({ id, choice }) =>
                variable(Option.getOrElse(R.get(variables, id), () => nameOf(choice.name))),
              ),
              variants: Arr.map(
                found,
                (path) =>
                  new DataModel.Variant({
                    keys: Arr.map(some, (selector) => keyOf(selector, path)),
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
