/**
 * Finds the MessageFormat 2 text in a TypeScript file: the first argument of
 * `Message.make`, and each string in `Translation.make` or `partial`. It goes
 * by the file's imports and syntax alone, so it needs no type checker.
 */
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as String from "effect/String";
import type {
  CallExpression,
  Node,
  NoSubstitutionTemplateLiteral,
  PropertyAssignment,
  SourceFile,
  StringLiteral,
} from "@typescript/native/ast";
import * as syntax from "@typescript/native/ast/is";
import { offsetsOf } from "./literal";

type Text = NoSubstitutionTemplateLiteral | StringLiteral;

/** One message's text, and where it is in the file. */
export interface Embedded {
  readonly text: string;
  /** The position after the opening quote. */
  readonly start: number;
  /** The position of the closing quote. */
  readonly end: number;
  /** Where each character of `text` is, from `start`, then where it ends. */
  readonly offsets: ReadonlyArray<number>;
  /** A translation's locale; none for a source message. */
  readonly locale: Option.Option<string>;
  /** The parameters `Message.make`'s `params` names. */
  readonly params: ReadonlyArray<string>;
}

const root = "@thomasfosterau/effect-l10n";

/** What a name in the file stands for, as a path from the package's root. */
type Path = ReadonlyArray<string>;
type Bindings = Record.ReadonlyRecord<string, Path>;

/** The path a module specifier names, if it is the package or one of its modules. */
const moduleOf = (specifier: string): Option.Option<Path> => {
  if (specifier === root) return Option.some([]);
  return String.startsWith(`${root}/`)(specifier)
    ? Option.some([String.slice(String.length(root) + 1)(specifier)])
    : Option.none();
};

const bindingsOf = (file: SourceFile): Bindings =>
  Record.fromEntries(
    Array.flatMap(file.statements, (statement): ReadonlyArray<readonly [string, Path]> => {
      if (
        !syntax.isImportDeclaration(statement) ||
        !syntax.isStringLiteral(statement.moduleSpecifier)
      ) {
        return [];
      }
      const bindings = statement.importClause?.namedBindings;
      return Option.match(moduleOf(statement.moduleSpecifier.text), {
        onNone: () => [],
        onSome: (path) => {
          if (bindings === undefined) return [];
          return syntax.isNamespaceImport(bindings)
            ? [[bindings.name.text, path]]
            : Array.map(bindings.elements, (element) => [
                element.name.text,
                [...path, (element.propertyName ?? element.name).text],
              ]);
        },
      });
    }),
  );

const pathOf = (bindings: Bindings, expression: Node): Option.Option<Path> => {
  if (syntax.isIdentifier(expression)) return Record.get(bindings, expression.text);
  return syntax.isPropertyAccessExpression(expression)
    ? Option.map(pathOf(bindings, expression.expression), (path) => [...path, expression.name.text])
    : Option.none();
};

const embed = (
  file: SourceFile,
  node: Text,
  about: Pick<Embedded, "locale" | "params">,
): Embedded => {
  const start = node.getStart(file) + 1;
  // A string being typed may have no closing quote yet.
  const closed = node.end > start && file.text[node.end - 1] === file.text[start - 1];
  const end = closed ? node.end - 1 : node.end;
  return { text: node.text, start, end, offsets: offsetsOf(file.text.slice(start, end)), ...about };
};

/** A string, or a template without `${…}`. */
const isLiteral = (node: Node): node is Text =>
  syntax.isStringLiteral(node) || syntax.isNoSubstitutionTemplateLiteral(node);

const literalAt = (nodes: ReadonlyArray<Node>, index: number): Option.Option<Text> =>
  Option.filter(Array.get(nodes, index), isLiteral);

const propertiesAt = (
  nodes: ReadonlyArray<Node>,
  index: number,
): ReadonlyArray<PropertyAssignment> =>
  Option.match(Option.filter(Array.get(nodes, index), syntax.isObjectLiteralExpression), {
    onNone: () => [],
    onSome: (object) => Array.filter(object.properties, syntax.isPropertyAssignment),
  });

/** The parameters named in `Message.make`'s options. */
const paramsOf = (call: CallExpression): ReadonlyArray<string> =>
  Array.flatMap(propertiesAt(call.arguments, 1), (property) =>
    syntax.isIdentifier(property.name) && property.name.text === "params"
      ? Array.filterMap(propertiesAt([property.initializer], 0), ({ name }) =>
          syntax.isIdentifier(name) || syntax.isStringLiteral(name)
            ? Result.succeed(name.text)
            : Result.failVoid,
        )
      : [],
  );

const messagesIn = (
  file: SourceFile,
  bindings: Bindings,
  call: CallExpression,
): ReadonlyArray<Embedded> => {
  const callee = Option.map(pathOf(bindings, call.expression), Array.join("."));
  if (Option.contains(callee, "Message.make")) {
    return Array.map(Option.toArray(literalAt(call.arguments, 0)), (literal) =>
      embed(file, literal, { locale: Option.none(), params: paramsOf(call) }),
    );
  }
  if (!Option.exists(callee, (name) => /^Translation\.(?:make|partial)$/.test(name))) return [];
  const locale = Option.map(literalAt(call.arguments, 1), ({ text }) => text);
  return Array.filterMap(propertiesAt(call.arguments, 2), ({ initializer }) =>
    isLiteral(initializer)
      ? Result.succeed(embed(file, initializer, { locale, params: [] }))
      : Result.failVoid,
  );
};

/** Every message text in a file, in order. */
export const embedded = (file: SourceFile): ReadonlyArray<Embedded> => {
  const bindings = bindingsOf(file);
  if (Record.isEmptyReadonlyRecord(bindings)) return [];
  const found = Array.empty<Embedded>();
  const visit = (node: Node): void => {
    if (syntax.isCallExpression(node)) {
      found.push(...messagesIn(file, bindings, node));
    }
    node.forEachChild(visit);
  };
  visit(file);
  return found;
};

/** The position in the file of an offset in a message's text. */
export const positionOf = (message: Embedded, offset: number): number =>
  message.start +
  Option.getOrElse(Array.get(message.offsets, offset), () => message.end - message.start);

/** The offset in a message's text of a position in the file. */
export const offsetOf = (message: Embedded, position: number): number =>
  Option.getOrElse(
    Array.findFirstIndex(message.offsets, (offset) => message.start + offset >= position),
    () => String.length(message.text),
  );

/** The message whose text a position is in, the ends included. */
export const messageAt = (
  messages: ReadonlyArray<Embedded>,
  position: number,
): Option.Option<Embedded> =>
  Array.findFirst(messages, ({ start, end }) => start <= position && position <= end);
