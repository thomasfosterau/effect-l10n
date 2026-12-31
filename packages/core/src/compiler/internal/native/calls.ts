// What a native target's code needs from a function call and the shape of a
// project, whichever language it writes.
import * as Array from "effect/Array";
import type * as Data from "effect/Data";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { type Dispatch } from "./dispatch";
import * as ListPatterns from "./listPatterns";
import { literalOf } from "./numbers";
import * as RelativeTime from "./relativeTime";
import { World } from "./tree";
import { OptionValue, Value } from "./values";

/** A value a function formats. */
export type Call = Data.TaggedEnum.Value<Value, "Call">;

/** A literal option's value if `schema` has it; `Intl`'s default otherwise, as the reference. */
const choice = <A extends string>(
  value: Call,
  name: string,
  schema: Schema.Codec<A>,
  fallback: A,
): A =>
  Option.getOrElse(
    Option.filter(literalOf(value.options, name), Schema.is(schema)),
    () => fallback,
  );

/** The patterns a `:l10n:list` joins its items with. */
export const listPatternsOf = (value: Call, locale: string) =>
  ListPatterns.listPatterns(
    locale,
    choice(value, "type", ListPatterns.Type, "conjunction"),
    choice(value, "style", ListPatterns.Style, "long"),
  );

/** The patterns and names a `:l10n:relativeTime` has. */
export const relativeTimeOf = (value: Call, locale: string) =>
  RelativeTime.relativeTime(
    locale,
    choice(value, "unit", RelativeTime.Unit, "day"),
    choice(value, "style", RelativeTime.Style, "long"),
    choice(value, "numeric", Schema.Literals(["always", "auto"]), "always"),
  );

/** How much an `:offset` adds. */
export const offsetOf = (value: Call): number => {
  const by = (name: string) =>
    Option.getOrElse(Option.map(literalOf(value.options, name), Number), () => 0);
  return by("add") - by("subtract");
};

/** Whether a `:currency`'s digits are known here, rather than by its currency at run time. */
export const hasKnownDigits = (value: Call): boolean =>
  OptionValue.$is("Literal")(value.options["currency"]) ||
  Array.some(["fractionDigits", "minimumSignificantDigits", "maximumSignificantDigits"], (name) =>
    Record.has(value.options, name),
  );

/** What a call that can't format its operand shows in braces. */
export const fallbackSourceOf = (value: Call): string =>
  Option.match(value.operand, {
    onNone: () => `:${value.fn}`,
    onSome: (operand) =>
      Value.$is("Param")(operand)
        ? `$${operand.name}`
        : Value.$is("Literal")(operand)
          ? `|${operand.text}|`
          : `:${value.fn}`,
  });

type Branches = Data.TaggedEnum.Value<Dispatch, "Branch">["branches"];

/** A decision's branches for exact keys, and the rest. */
export const splitBranches = (branches: Branches) => ({
  equals: Array.flatMap(branches, ({ world, tree }) =>
    World.$is("Equals")(world) ? [{ key: world.key, tree }] : [],
  ),
  others: Array.filter(branches, ({ world }) => !World.$is("Equals")(world)),
});

/** An accessor's code, and the names of the namespaces it is in, outermost first. */
export interface Nested {
  readonly path: ReadonlyArray<string>;
  readonly code: string;
}

/** The accessors under `prefix`, then each nested namespace, in first-seen order. */
export const nest = (
  accessors: ReadonlyArray<Nested>,
  namespace: (name: string, body: string) => string,
  prefix: ReadonlyArray<string> = [],
): string => {
  const depth = prefix.length;
  const inside = Array.filter(accessors, (accessor) =>
    Array.every(prefix, (name, index) => accessor.path[index] === name),
  );
  const here = Array.filter(inside, (nested) => nested.path.length === depth);
  const children = Array.dedupe(
    Array.flatMap(inside, (nested) => Option.toArray(Array.get(nested.path, depth))),
  );
  return Array.join(
    [
      ...Array.map(here, (nested) => nested.code),
      ...Array.map(children, (name) => namespace(name, nest(inside, namespace, [...prefix, name]))),
    ],
    "\n\n",
  );
};
