/**
 * Paraglide's (inlang's) JSON message files: `{name}` placeholders, markup,
 * and messages that select one of their variants.
 *
 * @since 0.3.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as DataModel from "../messageformat/DataModel";
import { type Imported, type InvalidFile, Reason } from "./Import";
import {
  append,
  call,
  type Call,
  freeName,
  functionRef,
  isName,
  literal,
  messageOf,
  nameOf,
  type Part,
  reference,
  type Row,
  shownIn,
  type Value,
  variable,
} from "./internal/model";
import {
  checkTexts,
  collect,
  type Converted,
  decodeFile,
  invalid,
  leaves,
  type Parsed,
  unsupported,
} from "./internal/read";
import { dateTimeCall, numberCall, relativeTimeCall } from "./internal/styles";
import { InvalidSyntax, UnsupportedFeature } from "./MessageFormat1Error";

const Complex = Schema.Tuple([
  Schema.Struct({
    declarations: Schema.optionalKey(Schema.Array(Schema.String)),
    selectors: Schema.optionalKey(Schema.Array(Schema.String)),
    match: Schema.Record(Schema.String, Schema.String),
    description: Schema.optionalKey(Schema.String),
  }),
]);
type Complex = (typeof Complex.Type)[0];

/** A variable as the file names it, which MessageFormat 2 may not allow. */
interface Ref {
  readonly ref: string;
}

type Raw = string | Ref;

/** A function as the file names it. */
interface Annotation {
  readonly name: string;
  readonly options: Record.ReadonlyRecord<string, Raw>;
}

/** A `local`: another name for a variable or a text, or what a function makes of it. */
interface Local {
  readonly arg: Raw;
  readonly annotation: Option.Option<Annotation>;
}

type Locals = Record.ReadonlyRecord<string, Local>;

const unescape = (text: string): string => text.replaceAll(/\\([|\\}])/g, "$1");

/** One `name=value` pair, whose value is `|quoted|`, `$variable` or a word; `@name` is an attribute. */
interface Pair {
  readonly attribute: boolean;
  readonly name: string;
  readonly value: Option.Option<Raw>;
}

const pairSyntax = (word: string) =>
  new RegExp(
    globalThis.String
      .raw`\s*(@)?([^\s=/@|]+)(?:\s*=\s*(?:\|((?:\\.|[^|\\])*)\||\$([^\s=/@|]+)|(${word})))?`,
    "gsy",
  );
// `timeZone=Europe/Berlin` is one word, but `{#icon name=x/}` ends at the slash.
const functionPairs = pairSyntax(globalThis.String.raw`[^\s$|]\S*`);
const markupPairs = pairSyntax(globalThis.String.raw`[^\s=/@$|][^\s=/@]*`);

const pairsOf = (syntax: RegExp, text: string): Option.Option<ReadonlyArray<Pair>> => {
  const found = Array.fromIterable(text.matchAll(syntax));
  const length = Array.reduce(found, 0, (total, [pair]) => total + pair.length);
  if (String.isNonEmpty(String.trim(text.slice(length)))) return Option.none();
  return Option.some(
    Array.map(found, ([, at, name = "", quoted, ref, word]) => ({
      attribute: at !== undefined,
      name,
      value: Option.firstSomeOf<Raw>([
        Option.map(Option.fromUndefinedOr(quoted), unescape),
        Option.map(Option.fromUndefinedOr(ref), (target) => ({ ref: target })),
        Option.fromUndefinedOr(word),
      ]),
    })),
  );
};

/** A function's options; each has a value. */
const optionsOf = (text: string): Option.Option<Record.ReadonlyRecord<string, Raw>> =>
  Option.flatMap(pairsOf(functionPairs, text), (pairs) =>
    Option.map(
      Option.all(
        Array.map(pairs, ({ attribute, name, value }) =>
          attribute ? Option.none() : Option.map(value, (given) => [name, given] as const),
        ),
      ),
      Record.fromEntries,
    ),
  );

const localSyntax =
  /^local\s+([^\s=:]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s=:"]+))\s*(?::\s*([^\s=:]+(?::[^\s=:]+)?)(.*))?$/s;

const parseLocal = (declaration: string): Parsed<readonly [string, Local]> => {
  const match = localSyntax.exec(declaration);
  if (match === null) return invalid(0, `a declaration, not \`${declaration}\``);
  const [, name = "", text, ref = "", fn, rest = ""] = match;
  const arg = text === undefined ? { ref } : text.replaceAll(/\\(.)/g, "$1");
  if (fn === undefined) return Result.succeed([name, { arg, annotation: Option.none() }]);
  return Option.match(optionsOf(rest), {
    onNone: () => invalid(0, `the options of \`${declaration}\` as \`name=value\``),
    onSome: (options) =>
      Result.succeed([name, { arg, annotation: Option.some({ name: fn, options }) }]),
  });
};

/** What a name stands for, once every other name for it is followed. */
const resolve = (locals: Locals, name: string): Parsed<Local> => {
  const follow = (current: string, seen: ReadonlyArray<string>): Parsed<Local> => {
    const local = Record.get(locals, current);
    if (Option.isNone(local)) {
      return Result.succeed({ arg: { ref: current }, annotation: Option.none() });
    }
    const { arg, annotation } = local.value;
    if (Predicate.isString(arg)) return Result.succeed(local.value);
    if (Array.contains(seen, arg.ref)) return invalid(0, `\`${name}\` not to name itself`);
    return Result.flatMap(follow(arg.ref, [...seen, arg.ref]), (inner) => {
      if (Option.isNone(annotation)) return Result.succeed(inner);
      return Option.isSome(inner.annotation)
        ? unsupported(0, `\`${current}\`, a function of formatted text`)
        : Result.succeed({ arg: inner.arg, annotation });
    });
  };
  return follow(name, [name]);
};

const checkedName = (name: string): Parsed<string> =>
  isName(nameOf(name)) ? Result.succeed(nameOf(name)) : unsupported(0, `the name \`${name}\``);

/** Options with each variable they name resolved. */
const resolveOptions = (
  locals: Locals,
  options: Record.ReadonlyRecord<string, Raw>,
): Parsed<Record.ReadonlyRecord<string, Value>> =>
  Result.map(
    Result.all(
      Array.map(Record.toEntries(options), ([name, value]) => {
        if (Predicate.isString(value)) return Result.succeed([name, value] as const);
        return Result.flatMap(
          resolve(locals, value.ref),
          ({ arg, annotation }): Parsed<readonly [string, Value]> => {
            if (Option.isSome(annotation)) return unsupported(0, `the option \`${name}\``);
            return Predicate.isString(arg)
              ? Result.succeed([name, arg])
              : Result.map(checkedName(arg.ref), (found) => [name, variable(found)]);
          },
        );
      }),
    ),
    Record.fromEntries,
  );

const offsetSyntax = /^\d{1,2}$/;

/** `:offset` for a number less an offset, or nothing where the offset is 0. */
const offsetCall = (offset: Value): Option.Option<Call> =>
  Predicate.isString(offset) && offsetSyntax.test(offset)
    ? Option.some({ name: "offset", options: { subtract: offset } })
    : Option.none();

const functions: Record.ReadonlyRecord<string, (options: Call["options"]) => Option.Option<Call>> =
  {
    number: numberCall,
    datetime: dateTimeCall,
    relativetime: relativeTimeCall,
    "icu:pound": ({ offset = "0", ...rest }) =>
      offset === "0" ? numberCall(rest) : offsetCall(offset),
  };

const callOf = (locals: Locals, { name, options }: Annotation): Parsed<Call> =>
  Result.flatMap(resolveOptions(locals, options), (given) =>
    Option.match(
      Option.flatMap(Record.get(functions, name), (make) => make(given)),
      {
        onNone: () => unsupported(0, `the function \`${name}\` with its options`),
        onSome: (found) => Result.succeed(found),
      },
    ),
  );

const parsePlaceholder = (
  locals: Locals,
  name: string,
  own: Option.Option<Annotation>,
): Parsed<Part> =>
  Result.gen(function* () {
    const { arg, annotation } = yield* resolve(locals, name);
    if (Option.isSome(own) && Option.isSome(annotation)) {
      return yield* unsupported(0, `a function of the formatted text \`${name}\``);
    }
    const styled = Option.orElse(own, () => annotation);
    if (Option.isNone(styled)) {
      return Predicate.isString(arg) ? arg : reference(yield* checkedName(arg.ref));
    }
    const found = yield* callOf(locals, styled.value);

    return Predicate.isString(arg)
      ? new DataModel.LiteralExpression({ arg: literal(arg), function: functionRef(found) })
      : call(yield* checkedName(arg.ref), found.name, found.options);
  });

const markupSyntax = /^([#/])\s*([^\s=/@]+)(.*?)(\/\s*)?$/s;

const isIdentifier = Schema.is(DataModel.Identifier);

const parseMarkup = (locals: Locals, body: string): Parsed<Part> =>
  Result.gen(function* () {
    const [, sigil, name = "", rest = "", slash] = markupSyntax.exec(body) ?? [];
    const pairs = Option.getOrUndefined(pairsOf(markupPairs, rest));
    if (name === "" || pairs === undefined) return yield* invalid(0, `markup, not \`{${body}}\``);
    const [options, attributes] = Array.partition(pairs, (pair) =>
      pair.attribute ? Result.fail(pair) : Result.succeed(pair),
    );
    const names = [name, ...Array.map(pairs, (pair) => pair.name)];
    if (!Array.every(names, isIdentifier)) return yield* unsupported(0, `the markup \`{${body}}\``);
    const given = yield* Result.all(
      Array.map(options, (pair) =>
        Option.match(pair.value, {
          onNone: () => invalid(0, `a value for \`${pair.name}\``),
          onSome: (value) => Result.succeed([pair.name, value] as const),
        }),
      ),
    );
    const resolved = yield* resolveOptions(locals, Record.fromEntries(given));

    return new DataModel.Markup({
      kind: sigil === "/" ? "close" : slash === undefined ? "open" : "standalone",
      name,
      options: functionRef({ name, options: resolved }).options,
      attributes: Record.fromEntries(
        Array.map(attributes, (pair) => [
          pair.name,
          Option.match(Option.filter(pair.value, Predicate.isString), {
            onNone: () => true as const,
            onSome: literal,
          }),
        ]),
      ),
    });
  });

const functionSyntax = /^([^\s:|{}]+):\s+([^\s=|{}]+)(.*)$/s;

const parseBody = (locals: Locals, body: string): Parsed<Part> => {
  if (/^[#/]/.test(body)) return parseMarkup(locals, body);
  const [, name = body, fn, rest = ""] = functionSyntax.exec(body) ?? [];
  if (fn === undefined) return parsePlaceholder(locals, name, Option.none());
  return Option.match(optionsOf(rest), {
    onNone: () => invalid(0, `the options of \`{${body}}\` as \`name=value\``),
    onSome: (options) => parsePlaceholder(locals, name, Option.some({ name: fn, options })),
  });
};

const tokenSyntax = /\\([{}\\])|\{((?:[^|}]|\|(?:\\.|[^|\\])*\|)*)\}|[^\\{]+|[^]/gs;

/** A problem in a placeholder is where the placeholder is. */
const moveTo =
  (offset: number) =>
  (reason: Reason): Reason =>
    Reason.match(reason, {
      InvalidSyntax: ({ expected }) => new InvalidSyntax({ offset, expected }),
      UnsupportedFeature: ({ feature }) => new UnsupportedFeature({ offset, feature }),
      DuplicateId: (duplicate) => duplicate,
    });

const parsePattern = (locals: Locals, source: string): Parsed<ReadonlyArray<Part>> =>
  Result.map(
    Result.all(
      Array.map(
        Array.fromIterable(source.matchAll(tokenSyntax)),
        ({ 0: text, 1: escaped, 2: body, index }): Parsed<Part> => {
          if (body !== undefined) return Result.mapError(parseBody(locals, body), moveTo(index));
          return Result.succeed(escaped ?? text);
        },
      ),
    ),
    (parts) => Array.reduce(parts, Array.empty<Part>(), append),
  );

type Keys = Record.ReadonlyRecord<string, string>;

/** One of a message's cases: the literal keys it matches, by selector, and its text. */
interface Case {
  readonly keys: Keys;
  readonly named: ReadonlyArray<string>;
  readonly pattern: string;
}

const caseOf = ([match, pattern]: readonly [string, string]): Case => {
  const pairs = Array.filterMap(match.split(","), (part) => {
    const [name = "", value = ""] = Array.map(part.split("="), String.trim);
    return name === "" || value === "" ? Result.failVoid : Result.succeed([name, value] as const);
  });
  return {
    keys: Record.fromEntries(Array.filter(pairs, ([, value]) => value !== "*")),
    named: Array.map(pairs, ([name]) => name),
    pattern,
  };
};

/** A selector, resolved: the input it reads, and its `plural` options if it is one. */
interface Selector {
  readonly name: string;
  readonly input: string;
  readonly plural: Option.Option<Record.ReadonlyRecord<string, Value>>;
}

const selectorOf = (locals: Locals, name: string): Parsed<Selector> =>
  Result.gen(function* () {
    const { arg, annotation } = yield* resolve(locals, name);
    if (Predicate.isString(arg))
      return yield* unsupported(0, `the selector \`${name}\`, a constant`);
    const input = yield* checkedName(arg.ref);
    if (Option.isNone(annotation)) return { name, input, plural: Option.none() };
    if (annotation.value.name !== "plural") {
      return yield* unsupported(0, `the selector \`${name}\`, which is formatted text`);
    }
    const options = yield* resolveOptions(locals, annotation.value.options);

    return { name, input, plural: Option.some(options) };
  });

/**
 * One selector of the converted message. An exact number and a plural of the
 * same input are two selectors in the file, and one here.
 */
interface Column {
  readonly input: string;
  readonly exact: Option.Option<string>;
  readonly plural: Option.Option<Selector>;
}

const isNumeric = (key: string): boolean => /^-?\d+(?:\.\d+)?$/.test(key);

/** The selectors in the order they count in, an exact number before the plural of its input. */
const ordered = (selectors: ReadonlyArray<Selector>): ReadonlyArray<Selector> => {
  const exactOf = (plural: Selector) =>
    Option.isSome(plural.plural)
      ? Array.findFirst(
          selectors,
          (other) => Option.isNone(other.plural) && other.input === plural.input,
        )
      : Option.none();
  return Array.dedupeWith(
    Array.flatMap(selectors, (selector) => [...Option.toArray(exactOf(selector)), selector]),
    (left, right) => left.name === right.name,
  );
};

const columnsOf = (
  selectors: ReadonlyArray<Selector>,
  cases: ReadonlyArray<Case>,
): ReadonlyArray<Column> =>
  Array.reduce(selectors, Array.empty<Column>(), (columns, selector) => {
    if (Option.isNone(selector.plural)) {
      return [
        ...columns,
        { input: selector.input, exact: Option.some(selector.name), plural: Option.none() },
      ];
    }
    const last = columns.at(-1);
    const exact = Option.filter(
      Option.flatMap(Option.fromUndefinedOr(last), (column) =>
        column.input === selector.input && Option.isNone(column.plural)
          ? column.exact
          : Option.none(),
      ),
      (name) =>
        Array.every(cases, ({ keys }) =>
          Option.match(Record.get(keys, name), {
            onNone: () => true,
            onSome: (key) => isNumeric(key) && !Record.has(keys, selector.name),
          }),
        ),
    );
    return [
      ...(Option.isSome(exact) ? columns.slice(0, -1) : columns),
      { input: selector.input, exact, plural: Option.some(selector) },
    ];
  });

/** A column's variable: how it is declared, and what its exact keys are less. */
interface Declared {
  readonly column: Column;
  readonly declaration: DataModel.Declaration;
  readonly subtract: number;
}

const pluralCall = (
  options: Record.ReadonlyRecord<string, Value>,
): Option.Option<readonly [Call, number]> => {
  const { type = "cardinal", offset = "0", ...digits } = options;
  if (offset !== "0") {
    return type === "cardinal" && Record.isEmptyReadonlyRecord(digits)
      ? Option.map(offsetCall(offset), (found) => [found, Number(offset)])
      : Option.none();
  }
  return Option.map(numberCall(digits), (found): readonly [Call, number] => [
    type === "ordinal" ? { ...found, options: { ...found.options, select: "ordinal" } } : found,
    0,
  ]);
};

const selectingCall = (
  column: Column,
  cases: ReadonlyArray<Case>,
): Parsed<readonly [Call, number]> => {
  if (Option.isSome(column.plural)) {
    return Option.match(Option.flatMap(column.plural.value.plural, pluralCall), {
      onNone: () => unsupported(0, `the options of \`${column.input}\`'s plural`),
      onSome: (found) => Result.succeed(found),
    });
  }
  const keys = Array.getSomes(
    Array.map(cases, (one) => Option.flatMap(column.exact, (name) => Record.get(one.keys, name))),
  );
  return Result.succeed([
    Array.every(keys, isNumeric)
      ? { name: "number", options: { select: "exact" } }
      : { name: "string", options: {} },
    0,
  ]);
};

/**
 * Declares each column's variable: the input itself where nothing else reads
 * it another way, and otherwise a variable of its own.
 */
const declare = (
  columns: ReadonlyArray<Column>,
  cases: ReadonlyArray<Case>,
  formatted: ReadonlyArray<string>,
  taken: ReadonlyArray<string>,
): Parsed<ReadonlyArray<Declared>> =>
  Result.gen(function* () {
    const calls = yield* Result.all(
      Array.map(columns, (column) =>
        Result.map(selectingCall(column, cases), ([found, subtract]) => ({
          column,
          found,
          subtract,
        })),
      ),
    );

    const step = (
      { names, declared }: { names: ReadonlyArray<string>; declared: ReadonlyArray<Declared> },
      { column, found, subtract }: (typeof calls)[number],
    ) => {
      const { input } = column;
      const alone = Array.filter(columns, (other) => other.input === input).length === 1;
      const value = call(input, found.name, found.options);
      const plain = found.name === "string" || Record.isEmptyReadonlyRecord(found.options);
      if (alone && plain && !Array.contains(formatted, input)) {
        const declaration = new DataModel.InputDeclaration({ value });
        return { names, declared: [...declared, { column, subtract, declaration }] };
      }
      const own = Option.match(column.plural, {
        onNone: () => `${input}_exact`,
        onSome: (plural) => nameOf(plural.name),
      });
      const name = freeName(names, isName(own) ? own : `${input}_plural`);
      const declaration = new DataModel.LocalDeclaration({ name, value });
      return {
        names: [...names, name],
        declared: [...declared, { column, subtract, declaration }],
      };
    };
    return Array.reduce(calls, { names: taken, declared: Array.empty<Declared>() }, step).declared;
  });

const keyIn = (keys: Keys, name: Option.Option<string>): Option.Option<string> =>
  Option.flatMap(name, (selector) => Record.get(keys, selector));

const pluralName = (column: Column): Option.Option<string> =>
  Option.map(column.plural, ({ name }) => name);

/** A case's key in a column. `other` is the catch-all, unless the column has another one. */
const columnKey = (
  { column, subtract }: Declared,
  cases: ReadonlyArray<Case>,
  { keys }: Case,
): string => {
  const exact = keyIn(keys, column.exact);
  if (Option.isSome(exact)) {
    return Option.isSome(column.plural)
      ? globalThis.String(Number(exact.value) - subtract)
      : exact.value;
  }
  const category = Option.getOrElse(keyIn(keys, pluralName(column)), () => "");
  const hasCatchall = Array.some(
    cases,
    (one) =>
      Option.isNone(keyIn(one.keys, column.exact)) &&
      Option.isNone(keyIn(one.keys, pluralName(column))),
  );
  return category === "other" && !hasCatchall ? "" : category;
};

const convertComplex = (key: string, message: Complex): Parsed<Converted> =>
  Result.gen(function* () {
    yield* checkTexts([
      key,
      ...(message.declarations ?? []),
      ...Array.flatMap(Record.toEntries(message.match), (entry) => entry),
    ]);
    const inputs = Array.filter(message.declarations ?? [], (text) => !text.startsWith("input"));
    const locals = Record.fromEntries(yield* Result.all(Array.map(inputs, parseLocal)));
    const cases = Array.map(Record.toEntries(message.match), caseOf);
    const patterns = yield* Result.all(
      Array.map(cases, ({ pattern }) => parsePattern(locals, pattern)),
    );
    const [only, ...more] = patterns;
    if (only === undefined) return yield* invalid(0, "a case in `match`");
    const description = Record.getSomes({
      description: Option.fromUndefinedOr(message.description),
    });
    // The only case is shown whatever it matches.
    if (Array.isReadonlyArrayEmpty(more)) {
      return {
        message: new DataModel.PatternMessage({ pattern: only }),
        warnings: [],
        ...description,
      };
    }
    const names = Array.filter(
      Array.dedupe([...(message.selectors ?? []), ...Array.flatMap(cases, ({ named }) => named)]),
      (name) => Array.some(cases, ({ keys }) => Record.has(keys, name)),
    );
    const selectors = yield* Result.all(Array.map(names, (name) => selectorOf(locals, name)));
    const columns = columnsOf(ordered(selectors), cases);
    const shown = shownIn(Array.flatten(patterns));
    const declared = yield* declare(
      columns,
      cases,
      Array.map(
        Array.filter(shown, ({ formatted }) => formatted),
        ({ name }) => name,
      ),
      [...Array.map(shown, ({ name }) => name), ...Array.map(columns, ({ input }) => input)],
    );

    const rows: ReadonlyArray<Row> = Array.zipWith(cases, patterns, (one, value) => ({
      keys: Array.map(declared, (column) => columnKey(column, cases, one)),
      value,
    }));
    // The first of two cases with the same keys wins.
    const variants = Array.dedupeWith(
      rows,
      (left, right) => Array.join(left.keys, "\0") === Array.join(right.keys, "\0"),
    );
    const complete = Array.some(variants, ({ keys }) => Array.every(keys, String.isEmpty));
    const fallback = complete
      ? []
      : [{ keys: Array.map(declared, () => ""), value: append([], key) }];
    return {
      message: messageOf(
        Array.map(declared, ({ declaration }) => declaration),
        [...variants, ...fallback],
      ),
      warnings: complete ? [] : [`It shows \`${key}\` when no case matches, as Paraglide does`],
      ...description,
    };
  });

const convertValue = (key: string, value: Schema.Json): Parsed<Converted> => {
  if (Predicate.isString(value)) {
    return Result.map(
      Result.andThen(checkTexts([value]), () => parsePattern({}, value)),
      (pattern) => ({ message: new DataModel.PatternMessage({ pattern }), warnings: [] }),
    );
  }
  return Option.match(Schema.decodeUnknownOption(Complex)(value), {
    onNone: () => invalid(0, "a message's text, or an array of its declarations and `match`"),
    onSome: ([message]) => convertComplex(key, message),
  });
};

/**
 * Reads a file's messages.
 *
 * @category reading
 * @since 0.3.0
 */
export const read = (text: string): Effect.Effect<Imported, InvalidFile> =>
  Effect.map(decodeFile(text), (json) =>
    collect(
      Array.map(
        leaves(json, () => false),
        ({ key, value }) => [key, convertValue(key, value)] as const,
      ),
    ),
  );
