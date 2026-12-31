/**
 * Where each character of a string literal's value is in its source text,
 * which differ after an escape such as `\n`.
 */
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as String from "effect/String";

/** An escape, a line break or one character. */
const pieces = /\\(?:u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|\r\n|[\s\S])|\r\n|[\s\S]/g;

const lineContinuation = /^\\[\r\n\u2028\u2029]/;

/** The offsets a piece gives the characters it stands for: usually one. */
const startsOf = (piece: string, at: number): ReadonlyArray<number> => {
  if (lineContinuation.test(piece)) return [];
  const hex = Option.fromUndefinedOr(/^\\u\{([0-9a-fA-F]+)\}$/.exec(piece)?.[1]);
  return Option.exists(hex, (digits) => Number.parseInt(digits, 16) > 0xffff) ? [at, at] : [at];
};

/**
 * The offset in `raw`, the text between a literal's quotes, of each UTF-16
 * unit of its value, then of its end.
 */
export const offsetsOf = (raw: string): ReadonlyArray<number> => {
  const [end, starts] = Array.mapAccum(raw.match(pieces) ?? [], 0, (at, piece) => [
    at + String.length(piece),
    startsOf(piece, at),
  ]);
  return Array.append(Array.flatten(starts), end);
};
