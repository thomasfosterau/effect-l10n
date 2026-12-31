/**
 * i18next's JSON files (format version 4): nested keys, `{{name}}`
 * placeholders, and a key per plural category and context.
 *
 * @since 0.3.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import type * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as DataModel from "../messageformat/DataModel";
import * as PluralRules from "../messageformat/internal/pluralRules";
import { type Imported, InvalidFile } from "./Import";
import {
  append,
  call,
  type Call,
  isName,
  messageOf,
  nameOf,
  type Part,
  reference,
} from "./internal/model";
import {
  checkTexts,
  collect,
  type Converted,
  decodeFile,
  invalid,
  isList,
  type Leaf,
  leaves,
  type Parsed,
  unsupported,
} from "./internal/read";
import { dateTimeCall, listCall, numberCall, relativeTimeCall } from "./internal/styles";

/**
 * How to read a file.
 *
 * @category models
 * @since 0.3.0
 */
export interface Options {
  /** The file's locale, whose plural categories its keys end in. */
  readonly locale: string;
  /**
   * The contexts the app passes, such as `male`. The file doesn't say
   * whether `friend_male` is `friend` in a context or a message of its own,
   * so a context that isn't named here stays in the key.
   */
  readonly contexts?: ReadonlyArray<string>;
}

/** An array's items have their index as their key. */
const valuesOf = (json: Schema.JsonObject): ReadonlyArray<Leaf> =>
  Array.flatMap(
    // i18next reads `null` as a missing message.
    Array.filter(
      leaves(json, () => false),
      ({ value }) => value !== null,
    ),
    ({ key, value }) =>
      isList(value)
        ? Array.map(
            valuesOf(
              Record.fromEntries(
                Array.map(value, (item, index): readonly [string, Schema.Json] => [
                  globalThis.String(index),
                  item,
                ]),
              ),
            ),
            (leaf) => ({ ...leaf, key: `${key}.${leaf.key}` }),
          )
        : [{ key, value }],
  );

type Texts = Record.ReadonlyRecord<string, string>;

/** What a text says, and what it does differently. */
interface Text {
  readonly pattern: ReadonlyArray<Part>;
  readonly warnings: ReadonlyArray<string>;
}

/** A format's options as `Intl` spells them, from `(style: long; numeric: auto)`. */
const formatOptions = (text: string, single: string): Texts =>
  !text.includes(":") && single !== "" && text !== ""
    ? { [single]: String.trim(text) }
    : Record.fromEntries(
        Array.map(Array.filter(text.split(";"), String.isNonEmpty), (option) => {
          const [name = "", ...rest] = option.split(":");
          return [String.trim(name), String.trim(Array.join(rest, ":")).replaceAll(/^'+|'+$/g, "")];
        }),
      );

const formats: Record.ReadonlyRecord<string, (options: string) => Option.Option<Call>> = {
  number: (options) => numberCall(formatOptions(options, "")),
  currency: (options) => numberCall({ ...formatOptions(options, "currency"), style: "currency" }),
  datetime: (options) => dateTimeCall(formatOptions(options, "")),
  relativetime: (options) => {
    const { range = "day", ...rest } = formatOptions(options, "range");
    return relativeTimeCall({ ...rest, unit: range });
  },
  list: (options) => listCall(formatOptions(options, "")),
};

const placeholderSyntax = /^(?:-\s*)?([^,]+?)\s*(?:,\s*(.+))?$/s;
const formatSyntax = /^(\w+)\s*(?:\((.*)\))?$/s;

const placeholder = (body: string, offset: number): Parsed<Text> => {
  const [, path = "", format] = placeholderSyntax.exec(String.trim(body)) ?? [];
  const name = nameOf(path);
  if (!isName(name)) return unsupported(offset, `the placeholder \`{{${body}}}\``);
  const warnings = name === path ? [] : [`\`${path}\` is now \`${name}\``];
  if (format === undefined) return Result.succeed({ pattern: [reference(name)], warnings });
  const [, fn = "", options = ""] = formatSyntax.exec(format) ?? [];
  const found = Option.flatMap(Record.get(formats, String.toLowerCase(fn)), (make) =>
    // `{{n, number}}` takes no options, as `{{n, number()}}` does.
    make(options),
  );
  return Option.match(found, {
    onNone: () => unsupported(offset, `the format \`${format}\``),
    onSome: (styled) =>
      Result.succeed({
        pattern: [call(name, styled.name, styled.options)],
        warnings:
          styled.differs === undefined
            ? warnings
            : [...warnings, `The format \`${format}\` differs: ${styled.differs}`],
      }),
  });
};

const tokenSyntax = /\$t\(([^()]*)\)|\{\{(.+?)\}\}|\$t\(|[^${]+|[^]/gs;

/** Reads a text; `within` holds the keys whose texts are being put in one another. */
const parseText = (
  source: string,
  textAt: (key: string) => Option.Option<string>,
  within: ReadonlyArray<string>,
): Parsed<Text> => {
  const parseToken = (token: RegExpExecArray): Parsed<Text> => {
    const [text, nested, body] = token;
    if (body !== undefined) return placeholder(body, token.index);
    if (nested === undefined && text !== "$t(") {
      return Result.succeed({ pattern: [text], warnings: [] });
    }
    const key = String.trim(nested ?? "");
    const found = Array.contains(within, key) ? Option.none() : textAt(key);
    return Option.match(found, {
      onNone: () => unsupported(token.index, `the nested message \`${text}\``),
      onSome: (inner) => parseText(inner, textAt, [...within, key]),
    });
  };
  return Result.map(
    Result.andThen(checkTexts([source]), () =>
      Result.all(Array.map(Array.fromIterable(source.matchAll(tokenSyntax)), parseToken)),
    ),
    (parts) => ({
      pattern: Array.reduce(
        Array.flatMap(parts, ({ pattern }) => pattern),
        Array.empty<Part>(),
        append,
      ),
      warnings: Array.flatMap(parts, ({ warnings }) => warnings),
    }),
  );
};

/** A key's parts: `friend_male_one` is `friend` for `male` and `one`. */
interface KeyParts {
  readonly key: string;
  readonly base: string;
  readonly context: string;
  readonly suffix: string;
}

const suffixSyntax = /^(.+?)(?:_(zero|one|two|few|many|other))$/s;

const partsOf = (key: string, texts: Texts, contexts: ReadonlyArray<string>): KeyParts => {
  const [, stem = key, suffix = ""] = suffixSyntax.exec(key) ?? [];
  // `step_one` alone is a message about step one.
  const counted = suffix !== "" && Record.has(texts, `${stem}_other`);
  const rest = counted ? stem : key;
  const context = Array.findFirst(
    contexts,
    (name) => rest.endsWith(`_${name}`) && rest.length > name.length + 1,
  );
  return {
    key,
    base: Option.match(context, {
      onNone: () => rest,
      onSome: (name) => rest.slice(0, -name.length - 1),
    }),
    context: Option.getOrElse(context, () => ""),
    suffix: counted ? suffix : "",
  };
};

const ordinalEnd = "_ordinal";

/** The plural keys a message's variants have, besides the catch-all. */
const countKeys = (
  parts: ReadonlyArray<KeyParts>,
  categories: ReadonlyArray<string>,
  ordinal: boolean,
): ReadonlyArray<string> => {
  const used = Array.dedupe(Array.map(parts, ({ suffix }) => suffix));
  // Without a key for a category, i18next shows the key without one, if there is.
  const hasPlain = used.length > 1 && Array.contains(used, "");
  // `_zero` is for 0 in every language, whatever its categories.
  const exact = !ordinal && Array.contains(used, "zero") ? ["0"] : [];
  return [
    ...exact,
    ...Array.filter(
      categories,
      (name) => name !== "other" && (hasPlain || Array.contains(used, name)),
    ),
  ];
};

/** The message that a base key's texts make together. */
const combine = (
  base: string,
  parts: ReadonlyArray<KeyParts>,
  locale: string,
  parseKey: (key: string) => Parsed<Text>,
): Parsed<Converted> =>
  Result.gen(function* () {
    yield* checkTexts([base]);
    const ordinal = base.endsWith(ordinalEnd);
    const rules = PluralRules.rules(locale, { type: ordinal ? "ordinal" : "cardinal" });
    const contexts = Array.filter(
      Array.dedupe(Array.map(parts, ({ context }) => context)),
      String.isNonEmpty,
    );
    const counted = Array.some(parts, ({ suffix }) => suffix !== "");
    const counts = countKeys(parts, rules.resolvedOptions().pluralCategories, ordinal);

    const selectors = {
      context: Array.match(contexts, {
        onEmpty: () => [],
        onNonEmpty: () => [call("context", "string")],
      }),
      count: counted ? [call("count", "number", ordinal ? { select: "ordinal" } : {})] : [],
    };

    // The text that i18next finds first: the context's own before the others'.
    const find = (context: string, count: string): Option.Option<KeyParts> => {
      const suffixes = count === "0" ? ["zero", rules.select(0)] : [count === "" ? "other" : count];
      const wanted = [
        ...Array.map(suffixes, (suffix) => ({ context, suffix })),
        { context, suffix: "" },
        ...Array.map(suffixes, (suffix) => ({ context: "", suffix })),
        { context: "", suffix: "" },
      ];
      return Option.firstSomeOf(
        Array.map(wanted, (want) =>
          Array.findFirst(
            parts,
            (part) => part.context === want.context && part.suffix === want.suffix,
          ),
        ),
      );
    };

    const cells = Array.flatMap([...contexts, ""], (context) =>
      Array.filterMap([...counts, ""], (count) =>
        Result.fromOption(
          Option.map(find(context, count), (part) => ({ context, count, part })),
          () => undefined,
        ),
      ),
    );
    const texts = yield* Result.all(
      Array.map(cells, (cell) =>
        Result.map(parseKey(cell.part.key), (text) => ({ ...cell, text })),
      ),
    );

    const complete = Array.some(cells, ({ context, count }) => context === "" && count === "");
    const unused = Array.filter(
      parts,
      ({ key }) => !Array.some(cells, ({ part }) => part.key === key),
    );
    const warnings = Array.dedupe([
      ...Array.flatMap(texts, ({ text }) => text.warnings),
      ...Array.map(
        unused,
        ({ key }) => `The text of \`${key}\` is left out: the others come first`,
      ),
      ...(complete ? [] : [`It shows \`${base}\` in any other context, as i18next does`]),
    ]);
    const keysOf = (context: string, count: string): ReadonlyArray<string> => [
      ...Array.map(selectors.context, () => context),
      ...Array.map(selectors.count, () => count),
    ];
    const rows = Array.map(texts, (cell) => ({
      keys: keysOf(cell.context, cell.count),
      value: cell.text.pattern,
    }));
    const fallback = complete ? [] : [{ keys: keysOf("", ""), value: append([], base) }];
    return {
      message: messageOf(
        Array.map(
          [...selectors.context, ...selectors.count],
          (value) => new DataModel.InputDeclaration({ value }),
        ),
        [...rows, ...fallback],
      ),
      warnings,
    };
  });

/**
 * Reads a file's messages. A key's plural forms and contexts make one
 * message, which selects on `$context` and `$count` as i18next does; ordinal
 * forms make another, whose key ends in `_ordinal`. A nested message
 * (`$t(key)`) is put in the text that names it, when it has one text.
 *
 * @category reading
 * @since 0.3.0
 */
export const read = Effect.fnUntraced(function* (
  text: string,
  options: Options,
): Effect.fn.Return<Imported, InvalidFile> {
  const { locale, contexts = [] } = options;
  yield* Effect.try({
    try: () => PluralRules.rules(locale, {}),
    catch: () => new InvalidFile({ details: `\`${locale}\` isn't a locale` }),
  });
  const found = valuesOf(yield* decodeFile(text));

  const [strings, others] = Array.partition(found, ({ key, value }) =>
    Predicate.isString(value) ? Result.succeed([key, value] as const) : Result.fail(key),
  );
  const texts = Record.fromEntries(strings);
  const parts = Array.map(strings, ([key]) => partsOf(key, texts, contexts));
  const groups = Array.groupBy(parts, ({ base }) => base);
  const single = (key: string) =>
    Option.filter(Record.get(texts, key), () =>
      Option.exists(Record.get(groups, key), (group) => group.length === 1),
    );
  const parseKey = (key: string) =>
    parseText(
      Option.getOrElse(Record.get(texts, key), () => ""),
      single,
      [key],
    );
  return collect([
    ...Array.map(others, (key) => [key, invalid(0, "a message's text")] as const),
    ...Array.map(
      Record.toEntries(groups),
      ([base, group]) => [base, combine(base, group, locale, parseKey)] as const,
    ),
  ]);
});
