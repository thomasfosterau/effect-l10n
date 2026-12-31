import * as Array from "effect/Array";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as DataModel from "../DataModel";

/** The function a variable resolves to, following `.local $a = {$b}` chains. */
export const functionOf = (
  message: Pick<DataModel.Message, "declarations">,
  name: string,
  visited: HashSet.HashSet<string> = HashSet.empty(),
): Option.Option<DataModel.FunctionRef> =>
  Option.flatMap(
    Array.findLast(message.declarations, (declaration) => declaration.name === name),
    (declaration) => {
      const value = declaration.value;
      if (value.function !== undefined) return Option.some(value.function);
      return value instanceof DataModel.VariableExpression &&
        value.arg.name !== name &&
        !HashSet.has(visited, value.arg.name)
        ? functionOf(message, value.arg.name, HashSet.add(visited, name))
        : Option.none();
    },
  );

/** How a selector's function compares keys. */
export const SelectionKind = Schema.Literals(["plural", "ordinal", "exact", "other"]);

export type SelectionKind = typeof SelectionKind.Type;

const pluralFunctions: ReadonlyArray<string> = ["number", "integer", "offset", "percent"];

/**
 * `plural` and `ordinal` match CLDR plural categories (and exact numbers),
 * `exact` only exact numbers; anything else is `other`.
 */
export const selectionKind = (fn: DataModel.FunctionRef): SelectionKind => {
  if (!Array.contains(pluralFunctions, fn.name)) return "other";
  // `:percent` has no `select` option.
  if (fn.name === "percent") return "plural";
  return Option.match(Record.get(fn.options, "select"), {
    onNone: (): SelectionKind => "plural",
    onSome: (operand): SelectionKind =>
      operand.type === "literal" && operand.value === "ordinal"
        ? "ordinal"
        : operand.type === "literal" && operand.value === "exact"
          ? "exact"
          : "plural",
  });
};
