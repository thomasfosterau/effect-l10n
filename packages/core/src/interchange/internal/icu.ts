// A parser for ICU MessageFormat 1, as `intl-messageformat` reads it: with
// its rich-text tags, and `#` as the number only directly in a plural's option.
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as String from "effect/String";
import { InvalidSyntax, MessageFormat1Error, UnsupportedFeature } from "../MessageFormat1Error";

type Parsed<A> = Result.Result<A, MessageFormat1Error>;

/** One option of a plural or select: its key, `=1` included, and its message. */
export interface Case {
  readonly key: string;
  readonly nodes: ReadonlyArray<Node>;
}

/** An argument that picks one of its cases. */
export interface Choice {
  readonly type: "choice";
  readonly kind: "plural" | "selectordinal" | "select";
  readonly name: string;
  /** What a plural subtracts before it picks a category, and from `#`. */
  readonly subtract: number;
  readonly cases: ReadonlyArray<Case>;
  readonly offset: number;
}

/** A node of a message; `offset` is where it starts in the source. */
export type Node =
  | { readonly type: "text"; readonly value: string }
  | { readonly type: "hash" }
  | { readonly type: "argument"; readonly name: string; readonly offset: number }
  | {
      readonly type: "format";
      readonly kind: "number" | "date" | "time";
      readonly name: string;
      readonly style: string;
      readonly offset: number;
    }
  | {
      readonly type: "tag";
      readonly name: string;
      readonly nodes: ReadonlyArray<Node>;
      readonly offset: number;
    }
  | Choice;

/** Where in a message the cursor is, which decides what its characters mean. */
interface Context {
  /** Inside an option or a tag, where `}` ends the text. */
  readonly nested: boolean;
  /** Directly inside a plural's option, where `#` is the number. */
  readonly plural: boolean;
  /** Whether `<b>` is a tag. */
  readonly tags: boolean;
}

const identifier = /[^\p{Pattern_Syntax}\p{Pattern_White_Space}]+/uy;
const whitespace = /\p{Pattern_White_Space}*/uy;
// Few enough digits for a number to hold exactly.
const integer = /[-+]?\d{1,15}/y;
const quotation = /'((?:[^']|'')*)'?/y;
const openingTag = /<([A-Za-z][-.\w\u00B7-\uFFFD]*)\s*(\/?)>/y;
const closingTag = /<\/([A-Za-z][-.\w\u00B7-\uFFFD]*)\s*>/y;
const tagStart = /<[/A-Za-z]/y;
/** A style, up to the argument's `}`: it may quote text and hold balanced braces. */
const styleText = /(?:[^'{}]|'[^']*'|\{[^{}]*\})+/y;

// The position in the source: plain mutable state that one `parse` call holds.
class Cursor {
  pos = 0;
  constructor(readonly source: string) {}

  /** The code unit at the cursor, or "" at the end. */
  peek(offset = 0): string {
    return this.source.charAt(this.pos + offset);
  }

  /** Whether a sticky pattern matches here; the cursor stays. */
  sees(pattern: RegExp): boolean {
    pattern.lastIndex = this.pos;
    return pattern.test(this.source);
  }

  /** Reads what a sticky pattern matches: its groups after the whole match. */
  read(pattern: RegExp): Option.Option<ReadonlyArray<string>> {
    pattern.lastIndex = this.pos;
    return Option.map(Option.fromNullishOr(pattern.exec(this.source)), (match) => {
      this.pos = pattern.lastIndex;
      return Array.map(match, (group) => group);
    });
  }

  skipWhitespace(): void {
    this.read(whitespace);
  }

  /** Reads one character if it is the next one. */
  take(char: string): boolean {
    if (this.peek() !== char) return false;
    this.pos++;
    return true;
  }

  fail(expected: string, offset = this.pos): Parsed<never> {
    return Result.fail(
      new MessageFormat1Error({ reason: new InvalidSyntax({ offset, expected }) }),
    );
  }

  /** Reads what a sticky pattern matches, or fails. */
  expect(pattern: RegExp, expected: string): Parsed<string> {
    return Option.match(Option.flatMap(this.read(pattern), Array.head), {
      onNone: () => this.fail(expected),
      onSome: Result.succeed,
    });
  }
}

/**
 * What an apostrophe stands for: itself when doubled or before ordinary
 * text, else the text it quotes, up to the next one.
 */
const readApostrophe = (cursor: Cursor, context: Context): string => {
  const next = cursor.peek(1);
  if (next === "'") {
    cursor.pos += 2;
    return "'";
  }
  const quotes = context.plural ? "{}<>#" : "{}<>";
  if (String.isEmpty(next) || !quotes.includes(next)) {
    cursor.pos++;
    return "'";
  }
  return Option.match(Option.flatMap(cursor.read(quotation), Array.get(1)), {
    onNone: () => "",
    onSome: (text) => text.replaceAll("''", "'"),
  });
};

const endsText = (cursor: Cursor, context: Context): boolean => {
  const char = cursor.peek();
  return (
    char === "" ||
    char === "{" ||
    (char === "}" && context.nested) ||
    (char === "#" && context.plural) ||
    (context.tags && cursor.sees(tagStart))
  );
};

const readText = (cursor: Cursor, context: Context): string => {
  let value = "";
  while (!endsText(cursor, context)) {
    if (cursor.peek() === "'") value += readApostrophe(cursor, context);
    else {
      value += cursor.peek();
      cursor.pos++;
    }
  }
  return value;
};

/** Nodes up to the end of the source, or the `}` or closing tag around them. */
const parseNodes = (cursor: Cursor, context: Context): Parsed<ReadonlyArray<Node>> =>
  Result.gen(function* () {
    const nodes: Array<Node> = [];
    for (;;) {
      const value = readText(cursor, context);
      if (String.isNonEmpty(value)) nodes.push({ type: "text", value });
      const char = cursor.peek();
      if (char === "" || char === "}" || cursor.source.startsWith("</", cursor.pos)) return nodes;
      if (cursor.take("#")) nodes.push({ type: "hash" });
      else if (char === "<") nodes.push(yield* parseTag(cursor, context));
      else nodes.push(yield* parseArgument(cursor, context));
    }
  });

const parseTag = (cursor: Cursor, context: Context): Parsed<Node> =>
  Result.gen(function* () {
    const offset = cursor.pos;
    const opening = Option.getOrElse(cursor.read(openingTag), (): ReadonlyArray<string> => []);
    const [, name = "", standalone] = opening;
    if (String.isEmpty(name)) return yield* cursor.fail("a tag without attributes");
    // As `intl-messageformat` does, which has no value to replace it with.
    if (standalone === "/") return { type: "text", value: `<${name}/>` };
    const nodes = yield* parseNodes(cursor, { ...context, nested: true });
    const closing = Option.flatMap(cursor.read(closingTag), Array.get(1));
    if (!Option.contains(closing, name)) {
      return yield* cursor.fail(`\`</${name}>\` to end the tag at ${offset}`);
    }

    return { type: "tag", name, nodes, offset };
  });

const formats = ["number", "date", "time"] as const;
const choices = ["plural", "selectordinal", "select"] as const;

const parseArgument = (cursor: Cursor, context: Context): Parsed<Node> =>
  Result.gen(function* () {
    const offset = cursor.pos;
    cursor.pos++;
    cursor.skipWhitespace();
    const name = yield* cursor.expect(identifier, "an argument's name");
    cursor.skipWhitespace();
    if (cursor.take("}")) return { type: "argument", name, offset };
    yield* cursor.expect(/,/y, "`,` or `}` after the argument's name");
    cursor.skipWhitespace();
    const type = yield* cursor.expect(identifier, "an argument's type");
    cursor.skipWhitespace();
    const format = Array.findFirst(formats, (kind) => kind === type);
    if (Option.isSome(format)) {
      const style = yield* parseStyle(cursor);
      return { type: "format", kind: format.value, name, style, offset };
    }
    const choice = Array.findFirst(choices, (kind) => kind === type);
    if (Option.isSome(choice)) {
      return yield* parseChoice(cursor, context, { kind: choice.value, name, offset });
    }
    return yield* Result.fail(
      new MessageFormat1Error({
        reason: new UnsupportedFeature({ offset, feature: `the argument type \`${type}\`` }),
      }),
    );
  });

/** A format's style, empty without one, and the argument's `}`. */
const parseStyle = (cursor: Cursor): Parsed<string> =>
  Result.gen(function* () {
    if (cursor.take("}")) return "";
    yield* cursor.expect(/,/y, "`,` or `}` after the argument's type");
    const style = String.trim(yield* cursor.expect(styleText, "a style"));
    if (String.isEmpty(style)) return yield* cursor.fail("a style");
    yield* cursor.expect(/\}/y, "`}` to end the argument");

    return style;
  });

const parseChoice = (
  cursor: Cursor,
  context: Context,
  argument: Pick<Choice, "kind" | "name" | "offset">,
): Parsed<Choice> =>
  Result.gen(function* () {
    const numeric = argument.kind !== "select";
    yield* cursor.expect(/,/y, "`,` and the options");
    cursor.skipWhitespace();
    const subtract =
      numeric && Option.isSome(cursor.read(/offset:/y)) ? yield* parseOffset(cursor) : 0;
    const cases: Array<Case> = [];
    for (;;) {
      cursor.skipWhitespace();
      if (cursor.take("}")) break;
      const at = cursor.pos;
      const key =
        numeric && cursor.take("=")
          ? `=${Number(yield* cursor.expect(integer, "a whole number after `=`"))}`
          : yield* cursor.expect(identifier, "an option");
      if (Array.some(cases, (other) => other.key === key)) {
        return yield* cursor.fail("an option that isn't there already", at);
      }
      cursor.skipWhitespace();
      yield* cursor.expect(/\{/y, "`{` and the option's message");
      const nodes = yield* parseNodes(cursor, { ...context, nested: true, plural: numeric });
      yield* cursor.expect(/\}/y, "`}` to end the option");
      cases.push({ key, nodes });
    }
    if (!Array.some(cases, ({ key }) => key === "other")) {
      return yield* cursor.fail("an `other` option", argument.offset);
    }

    return { type: "choice", ...argument, subtract, cases };
  });

const parseOffset = (cursor: Cursor): Parsed<number> => {
  cursor.skipWhitespace();
  return Result.map(cursor.expect(integer, "a whole number after `offset:`"), Number);
};

/** A message's nodes. */
export const parse = (source: string, tags: boolean): Parsed<ReadonlyArray<Node>> =>
  Result.gen(function* () {
    const cursor = new Cursor(source);
    if (source.includes("\0")) {
      return yield* cursor.fail("a character other than U+0000", source.indexOf("\0"));
    }
    const nodes = yield* parseNodes(cursor, { nested: false, plural: false, tags });
    if (cursor.pos < source.length) return yield* cursor.fail("a tag that was opened");

    return nodes;
  });
