// Lowered plans to JavaScript: each locale of a message becomes a function
// from a context and parameters to parts, calling the helpers in
// `internal.js`. Declarations are evaluated in order, so a variable is the
// constant its declaration binds.
import type * as Lowering from "@thomasfosterau/effect-l10n/compiler/Lowering";
import type * as Plan from "@thomasfosterau/effect-l10n/compiler/Plan";
import type * as DataModel from "@thomasfosterau/effect-l10n/messageformat/DataModel";
import { fallbackOf } from "@thomasfosterau/effect-l10n/messageformat/Formatter";
import * as Arr from "effect/Array";
import * as Match from "effect/Match";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { builtinIdentifier, customIdentifier, functions } from "./format";

const JsonString = Schema.fromJsonString(Schema.String);

/** A JavaScript string literal. */
export const quote = (text: string): string => Schema.encodeSync(JsonString)(text);

const nfc = (name: string) => name.normalize("NFC");

/** Variables in scope: each declared name, NFC, to the constant holding its value. */
type Scope = R.ReadonlyRecord<string, string>;

const variable = (scope: Scope, name: string): string =>
  Option.getOrElse(R.get(scope, nfc(name)), () => `$param(c, p, ${quote(nfc(name))})`);

const optionCode = (scope: Scope, operand: DataModel.Operand): string =>
  operand.type === "literal"
    ? `[1, ${quote(operand.value)}]`
    : `[0, ${variable(scope, operand.name)}]`;

const optionsCode = (scope: Scope, options: DataModel.Options): string => {
  const entries = Arr.filter(R.toEntries(options), ([name]) => !Str.startsWith("u:")(name));
  return Arr.isReadonlyArrayEmpty(entries)
    ? "{}"
    : `{ ${Arr.join(
        Arr.map(entries, ([name, operand]) => `${quote(name)}: ${optionCode(scope, operand)}`),
        ", ",
      )} }`;
};

/** Trailing `u:dir` and `u:id` arguments, left out when unset. */
const annotations = (scope: Scope, options: DataModel.Options): string => {
  const dir = Option.map(R.get(options, "u:dir"), (o) => optionCode(scope, o));
  const id = Option.map(R.get(options, "u:id"), (o) => optionCode(scope, o));
  return Option.match(id, {
    onNone: () => Option.match(dir, { onNone: () => "", onSome: (d) => `, ${d}` }),
    onSome: (i) => `, ${Option.getOrElse(dir, () => "undefined")}, ${i}`,
  });
};

/** The functions a project implements itself, by MessageFormat name; they replace defaults of the same name. */
type Custom = ReadonlyArray<string>;

const definition = (custom: Custom, name: string): string =>
  Arr.contains(custom, name)
    ? customIdentifier(name)
    : Arr.contains(functions, name)
      ? builtinIdentifier(name)
      : "undefined";

/**
 * Marks a `$site` expression for {@link hoist} to declare once per module.
 * JSON string literals escape U+0001, so it appears nowhere else in the code.
 */
const siteMark = "\u0001";

/**
 * Whether a call's options and operand are the same at every call: a default
 * function, literal options, and an operand that is a literal, a parameter
 * or absent, which carries no options of its own.
 */
const isStatic = (custom: Custom, scope: Scope, expression: DataModel.Expression): boolean =>
  expression.function !== undefined &&
  Arr.contains(functions, expression.function.name) &&
  !Arr.contains(custom, expression.function.name) &&
  Arr.every(R.values(expression.function.options), (o) => o.type === "literal") &&
  (!("arg" in expression) ||
    expression.arg.type === "literal" ||
    Option.isNone(R.get(scope, nfc(expression.arg.name))));

/** An expression's value. */
const expressionCode = (custom: Custom, scope: Scope, expression: DataModel.Expression): string => {
  const operand = Option.getOrElse(
    "arg" in expression
      ? Option.some(
          expression.arg.type === "literal"
            ? `$lit(${quote(expression.arg.value)})`
            : variable(scope, expression.arg.name),
        )
      : Option.none(),
    () => "undefined",
  );
  const fn = expression.function;
  if (fn === undefined) return operand;
  const options = optionsCode(scope, fn.options);
  const annotated = annotations(scope, fn.options);
  const source = quote(fallbackOf(expression));
  return isStatic(custom, scope, expression)
    ? `${siteMark}$site(${definition(custom, fn.name)}, ${options}${annotated})${siteMark}(c, ${operand}, ${source})`
    : `$call(c, ${definition(custom, fn.name)}, ${operand}, ${options}, ${source}${annotated})`;
};

/** Expressions lowering moved to fresh parameters, which the code formats in place. */
type Inlined = R.ReadonlyRecord<string, DataModel.Expression>;

const original = (inlined: Inlined, part: DataModel.Expression): DataModel.Expression =>
  "arg" in part && part.arg.type === "variable" && part.function === undefined
    ? Option.getOrElse(R.get(inlined, part.arg.name), () => part)
    : part;

/** Marks where a pattern's queued parts go; see `$q`. */
const queueMark = "\uffff";

/**
 * A parameter read with no function, as `$s` formats it: the placeholder's
 * code, if it isn't a declared variable and falls back to its own name.
 */
const plainParam = (scope: Scope, expression: DataModel.Expression): Option.Option<string> =>
  "arg" in expression &&
  expression.arg.type === "variable" &&
  expression.function === undefined &&
  Option.isNone(R.get(scope, nfc(expression.arg.name))) &&
  fallbackOf(expression) === `$${nfc(expression.arg.name)}`
    ? Option.some(`$s(c, p, ${quote(nfc(expression.arg.name))})`)
    : Option.none();

/**
 * A pattern, as a concatenation: on the string path each term is its text,
 * and on the parts path a placeholder or markup is a mark where its queued
 * parts go. Text goes inline when it is non-empty, free of the mark and
 * between non-text parts, so it is one text part; otherwise `$t` queues it.
 */
const patternCode = (
  custom: Custom,
  scope: Scope,
  inlined: Inlined,
  pattern: DataModel.Pattern,
): string => {
  const isText = (i: number) => P.isString(pattern[i]);
  const terms = Arr.map(pattern, (part, i) => {
    if (P.isString(part))
      return part !== "" && !Str.includes(queueMark)(part) && !isText(i - 1) && !isText(i + 1)
        ? quote(part)
        : `$t(c, ${quote(part)})`;
    if (part.type === "markup")
      return `$q(c, $mk(${quote(part.kind)}, ${quote(part.name)}, ${optionsCode(scope, part.options)}${Option.match(
        R.get(part.options, "u:id"),
        { onNone: () => "", onSome: (o) => `, ${optionCode(scope, o)}` },
      )}))`;
    const expression = original(inlined, part);
    return Option.getOrElse(
      plainParam(scope, expression),
      () =>
        `$ph(c, ${expressionCode(custom, scope, expression)}, ${quote(fallbackOf(expression))})`,
    );
  });
  return Arr.match(terms, { onEmpty: () => `""`, onNonEmpty: (codes) => Arr.join(codes, " + ") });
};

const thunk = (code: string) => `() => ${code}`;

/** A plan's parts, or `undefined` when nothing matches. */
const planCode = (custom: Custom, scope: Scope, plan: Plan.Plan, inlined: Inlined): string =>
  Match.valueTags(plan, {
    Leaf: (leaf) => patternCode(custom, scope, inlined, leaf.pattern),
    Chain: (chain) =>
      `$ch([${Arr.join(
        Arr.map(chain.plans, (p) => thunk(planCode(custom, scope, p, inlined))),
        ", ",
      )}])`,
    Switch: (node) => {
      // The reference compares keys after NFC; the first case of a key wins.
      const cases = Arr.dedupeWith(
        Arr.map(node.cases, (c) => ({ key: nfc(c.key), plan: c.plan })),
        (a: { readonly key: string }, b: { readonly key: string }) => a.key === b.key,
      );
      return `$sw(${variable(scope, node.selector)}, [${Arr.join(
        Arr.map(cases, (c) => quote(c.key)),
        ", ",
      )}], [${Arr.join(
        Arr.map(cases, (c) => thunk(planCode(custom, scope, c.plan, inlined))),
        ", ",
      )}]${node.otherwise === undefined ? "" : `, ${thunk(planCode(custom, scope, node.otherwise, inlined))}`})`;
    },
  });

interface Bound {
  readonly scope: Scope;
  readonly lines: ReadonlyArray<string>;
}

/** Binds each declaration to a constant, in order. */
const empty: Bound = { scope: {}, lines: [] };

const declare = (custom: Custom, lowered: Lowering.Lowered): Bound =>
  Arr.reduce(lowered.declarations, empty, (bound, declaration, i) => {
    const { name, value } = declaration;
    // An `.input`'s own operand reads the parameter.
    const scope = declaration.type === "input" ? R.remove(bound.scope, nfc(name)) : bound.scope;
    const constant = `v${i}`;
    return {
      scope: R.set(bound.scope, nfc(name), constant),
      lines: [
        ...bound.lines,
        `  const ${constant} = $bind(${expressionCode(custom, scope, value)}, ${quote(`$${nfc(name)}`)});`,
      ],
    };
  });

/** One locale's implementation, as an arrow function. */
export const implementation =
  (custom: Custom) =>
  (lowered: Lowering.Lowered): string => {
    const { scope, lines } = declare(custom, lowered);
    const inlined = R.fromEntries(
      Arr.map(lowered.preformat, (p) => [p.name, p.expression] as const),
    );
    const body = planCode(custom, scope, lowered.plan, inlined);
    return Arr.isReadonlyArrayEmpty(lines)
      ? `(c, p) => ${body}`
      : `(c, p) => {\n${Arr.join(lines, "\n")}\n  return ${body};\n}`;
  };

/** Call sites declared once per module, and the implementations that name them. */
export interface Hoisted {
  /** Each site's declaration. */
  readonly sites: ReadonlyArray<string>;
  /** The implementations, naming their sites. */
  readonly codes: ReadonlyArray<string>;
}

class UnknownHoistedSite extends Schema.TaggedError<
  UnknownHoistedSite,
  { readonly brand: unique symbol }
>()("UnknownHoistedSite", { site: Schema.String }) {}

/**
 * Declares once each call site that the module's {@link implementation}s
 * mark, as `s0`, `s1`, …, and refers to it by that name.
 */
export const hoist = (codes: ReadonlyArray<string>): Hoisted => {
  const pattern = new RegExp(`${siteMark}([^${siteMark}]*)${siteMark}`, "g");
  const sites = Arr.dedupe(
    Arr.flatMap(codes, (code) => Arr.map(Array.from(code.matchAll(pattern)), (m) => m[1] ?? "")),
  );
  const indices = MutableHashMap.fromIterable(
    Arr.map(sites, (site, index) => [site, index] as const),
  );
  const name = (site: string) =>
    `s${Option.match(MutableHashMap.get(indices, site), {
      onNone: () => {
        throw new UnknownHoistedSite({ site });
      },
      onSome: (index) => index,
    })}`;
  return {
    sites: Arr.map(sites, (site, i) => `const s${i} = /* @__PURE__ */ ${site};`),
    codes: Arr.map(codes, (code) => code.replaceAll(pattern, (_, site: string) => name(site))),
  };
};

/** The helpers a module's code calls: every `$name` outside its string literals. */
export const helpersUsed = (code: string): ReadonlyArray<string> =>
  Arr.sort(
    Arr.dedupe(code.replaceAll(/"(?:[^"\\]|\\.)*"/g, '""').match(/\$\w+/g) ?? []),
    Str.Order,
  );
