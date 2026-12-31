/**
 * The names that can go where the cursor is in a message's text. It reads the
 * text before the cursor, because a message being typed rarely parses.
 */
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as String from "effect/String";
import type { Functions } from "./findings";

export interface Completion {
  readonly kind: "variable" | "function";
  /** With its `$` or `:`. */
  readonly name: string;
}

export interface Completions {
  /** The offset of the `$` or `:` the completions replace from. */
  readonly start: number;
  readonly entries: Array.NonEmptyReadonlyArray<Completion>;
}

const name = globalThis.String.raw`[\p{L}\p{N}_.:-]*`;

/** A `$` in a placeholder that isn't closed, or after `.match`, `.input` or `.local`. */
const variable = new RegExp(
  globalThis.String.raw`(?:\{[^{}]*|\.(?:match|input|local)\s[^{}]*)(\$${name})$`,
  "u",
);

/** A `:` that starts a word in a placeholder that isn't closed. */
const called = new RegExp(globalThis.String.raw`\{(?:[^{}]*\s)?(:${name})$`, "u");

const variables = new RegExp(globalThis.String.raw`\$[\p{L}\p{N}_][\p{L}\p{N}_.:-]*`, "gu");

const typed = (pattern: RegExp, before: string): Option.Option<string> =>
  Option.fromUndefinedOr(pattern.exec(before)?.[1]);

interface Options {
  /** Parameters named outside the text. */
  readonly params: ReadonlyArray<string>;
  readonly functions: Functions;
  /** The names of the project's own functions. */
  readonly custom: ReadonlyArray<string>;
}

/** The completions at an offset in a message's text, if a name can go there. */
export const completions = (
  text: string,
  offset: number,
  options: Options,
): Option.Option<Completions> => {
  const before = text.slice(0, offset);
  const result = (
    word: string,
    kind: Completion["kind"],
    names: ReadonlyArray<string>,
  ): Option.Option<Completions> =>
    Array.match(Array.dedupe(names), {
      onEmpty: () => Option.none(),
      onNonEmpty: (found) =>
        Option.some({
          start: offset - String.length(word),
          entries: Array.map(found, (each) => ({ kind, name: each })),
        }),
    });
  return Option.orElse(
    Option.flatMap(typed(variable, before), (word) => {
      // The word at the cursor is still being typed, so it names nothing yet.
      const rest = `${before.slice(0, offset - word.length)} ${text.slice(offset).replace(/^[\p{L}\p{N}_.:-]+/u, "")}`;
      return result(word, "variable", [
        ...Array.map(options.params, (param) => `$${param}`),
        ...(rest.match(variables) ?? []),
      ]);
    }),
    () =>
      Option.flatMap(typed(called, before), (word) =>
        result(
          word,
          "function",
          Array.map([...Record.keys(options.functions), ...options.custom], (each) => `:${each}`),
        ),
      ),
  );
};
