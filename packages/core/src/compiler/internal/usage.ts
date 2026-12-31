import * as Array from "effect/Array";
import * as HashSet from "effect/HashSet";
import * as RegExp from "effect/RegExp";

/** One file of the app's code, with every word in it. */
interface Code {
  readonly text: string;
  readonly words: HashSet.HashSet<string>;
}

const wordsOf = (text: string): ReadonlyArray<string> => text.match(/[\p{ID_Continue}$]+/gu) ?? [];

/** Finds an accessor's name standing alone, with any space around its dots. */
const patternOf = (accessor: string): RegExp => {
  const dotted = Array.join(Array.map(accessor.split("."), RegExp.escape), String.raw`\s*\.\s*`);
  const before = /^[\p{ID_Continue}$]/u.test(accessor) ? String.raw`(?<![\p{ID_Continue}$])` : "";
  const after = /[\p{ID_Continue}$]$/u.test(accessor) ? String.raw`(?![\p{ID_Continue}$])` : "";
  return new globalThis.RegExp(`${before}${dotted}${after}`, "u");
};

const names = (code: ReadonlyArray<Code>, accessor: string): boolean => {
  const words = wordsOf(accessor);
  const pattern = patternOf(accessor);
  return Array.some(
    code,
    ({ text, words: found }) =>
      // The words rule out almost every file before the slower search.
      Array.every(words, (word) => HashSet.has(found, word)) && pattern.test(text),
  );
};

/**
 * The messages that no file's text names by any of their accessors. A
 * message without accessors can't be told, so it isn't one of them.
 */
export const unusedMessages = <M>(
  texts: ReadonlyArray<string>,
  messages: ReadonlyArray<M>,
  accessorsOf: (message: M) => ReadonlyArray<string>,
): ReadonlyArray<M> => {
  const code = Array.map(texts, (text): Code => ({
    text,
    words: HashSet.fromIterable(wordsOf(text)),
  }));
  return Array.filter(messages, (message) => {
    const accessors = accessorsOf(message);
    return (
      Array.isReadonlyArrayNonEmpty(accessors) &&
      !Array.some(accessors, (accessor) => names(code, accessor))
    );
  });
};
