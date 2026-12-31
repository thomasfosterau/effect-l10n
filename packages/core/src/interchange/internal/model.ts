// The data model's nodes, as the converters build them.
import * as Array from "effect/Array";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as DataModel from "../../messageformat/DataModel";

export type Part = DataModel.Pattern[number];

/** An option's value: a literal's text, or a variable. */
export type Value = string | DataModel.VariableRef;

/** A function and its options, and how what it formats differs, if it does. */
export interface Call {
  readonly name: string;
  readonly options: Record.ReadonlyRecord<string, Value>;
  readonly differs?: string;
}

export const isName: (name: string) => boolean = Schema.is(DataModel.Name);

/** A name in MessageFormat 2, where one can't start with a digit. */
export const nameOf = (name: string): string => (isName(name) ? name : `_${name}`);

export const literal = (value: string) => new DataModel.Literal({ value });
export const variable = (name: string) => new DataModel.VariableRef({ name });
export const reference = (name: string) =>
  new DataModel.VariableExpression({ arg: variable(name) });

export const functionRef = ({ name, options }: Call) =>
  new DataModel.FunctionRef({
    name,
    options: Record.map(options, (value) => (Predicate.isString(value) ? literal(value) : value)),
  });

export const call = (name: string, fn: string, options: Call["options"] = {}) =>
  new DataModel.VariableExpression({
    arg: variable(name),
    function: functionRef({ name: fn, options }),
  });

/** A pattern with one more part; text joins the text before it. */
export const append = (pattern: ReadonlyArray<Part>, part: Part): ReadonlyArray<Part> => {
  const last = pattern.at(-1);
  if (part === "") return pattern;
  return Predicate.isString(part) && Predicate.isString(last)
    ? [...pattern.slice(0, -1), `${last}${part}`]
    : [...pattern, part];
};

/** `name`, or the first name after it that isn't taken. */
export const freeName = (taken: ReadonlyArray<string>, name: string): string =>
  taken.includes(name) ? freeName(taken, `${name}_`) : name;

/** The variables a pattern shows, and whether each has a function. */
export const shownIn = (
  pattern: ReadonlyArray<Part>,
): ReadonlyArray<{ readonly name: string; readonly formatted: boolean }> =>
  Array.filterMap(pattern, (part) =>
    part instanceof DataModel.VariableExpression
      ? Result.succeed({ name: part.arg.name, formatted: part.function !== undefined })
      : Result.failVoid,
  );

/** A variant whose empty keys are catch-alls. */
export interface Row {
  readonly keys: ReadonlyArray<string>;
  readonly value: ReadonlyArray<Part>;
}

const keyOf = (key: string): DataModel.Key =>
  key === "" ? new DataModel.CatchallKey({}) : literal(key);

/** A message that selects on the declared variables, or the rows' text when there are none. */
export const messageOf = (
  declarations: ReadonlyArray<DataModel.Declaration>,
  rows: ReadonlyArray<Row>,
): DataModel.Message => {
  const variants = Array.filterMap(rows, ({ keys, value }) => {
    const found = Array.map(keys, keyOf);
    return Array.isReadonlyArrayNonEmpty(found)
      ? Result.succeed(new DataModel.Variant({ keys: found, value }))
      : Result.failVoid;
  });
  const selectors = Array.map(declarations, ({ name }) => variable(name));
  return Array.isReadonlyArrayNonEmpty(selectors) && Array.isReadonlyArrayNonEmpty(variants)
    ? new DataModel.SelectMessage({ declarations, selectors, variants })
    : new DataModel.PatternMessage({ pattern: Array.flatMap(rows, ({ value }) => value) });
};
