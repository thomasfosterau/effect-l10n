import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as String from "effect/String";

/** A place in a file as an editor gives it: the line and the UTF-16 unit in it, from 0. */
export const Position = Schema.Struct({ line: Schema.Int, character: Schema.Int });

export type Position = typeof Position.Type;

/** Where each line of a file starts, and where the file ends. */
export interface Lines {
  readonly starts: ReadonlyArray<number>;
  readonly end: number;
}

export const linesOf = (text: string): Lines => ({
  starts: [
    0,
    ...Array.map(
      Array.fromIterable(String.matchAll(/\r\n|\r|\n/g)(text)),
      ({ index = 0, 0: end }) => index + end.length,
    ),
  ],
  end: text.length,
});

/** The place of an offset in the file. */
export const placeOf = ({ starts }: Lines, offset: number): Position => {
  const line = Option.getOrElse(
    Array.findLastIndex(starts, (start) => start <= offset),
    () => 0,
  );
  return { line, character: offset - Option.getOrElse(Array.get(starts, line), () => 0) };
};

/** The offset of a place, or the file's end for a line it doesn't have. */
export const offsetAt = ({ starts, end }: Lines, { line, character }: Position): number =>
  Option.match(Array.get(starts, line), {
    onNone: () => end,
    onSome: (start) => Math.min(start + character, end),
  });
