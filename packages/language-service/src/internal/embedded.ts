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
import { offsetsOf } from "./literal";

// The parts of a syntax tree this reads. TypeScript 6's nodes and TypeScript 7's
// both have them, though neither's types accept the other's.
interface Node {
  readonly end: number;
  getStart(file?: SourceFile): number;
  forEachChild(visit: (node: Node) => void): void;
}
interface Text extends Node {
  readonly text: string;
}
interface NamespaceImport extends Node {
  readonly name: Text;
}
interface NamedImports extends Node {
  readonly elements: ReadonlyArray<{ readonly name: Text; readonly propertyName?: Text }>;
}
interface ImportDeclaration extends Node {
  readonly moduleSpecifier: Node;
  readonly importClause?: { readonly namedBindings?: NamespaceImport | NamedImports };
}
interface PropertyAccessExpression extends Node {
  readonly expression: Node;
  readonly name: Text;
}
interface CallExpression extends Node {
  readonly expression: Node;
  readonly arguments: ReadonlyArray<Node>;
}
interface ObjectLiteralExpression extends Node {
  readonly properties: ReadonlyArray<Node>;
}
interface PropertyAssignment extends Node {
  readonly name: Node;
  readonly initializer: Node;
}

/** A parsed file. */
export interface SourceFile extends Node {
  readonly text: string;
  readonly statements: ReadonlyArray<Node>;
}

/** TypeScript's node tests: the `typescript` module's own, or those of `typescript/ast/is`. */
export interface Syntax {
  isCallExpression(node: Node): node is CallExpression;
  isIdentifier(node: Node): node is Text;
  isImportDeclaration(node: Node): node is ImportDeclaration;
  isNamespaceImport(node: Node): node is NamespaceImport;
  isNoSubstitutionTemplateLiteral(node: Node): node is Text;
  isObjectLiteralExpression(node: Node): node is ObjectLiteralExpression;
  isPropertyAccessExpression(node: Node): node is PropertyAccessExpression;
  isPropertyAssignment(node: Node): node is PropertyAssignment;
  isStringLiteral(node: Node): node is Text;
}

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

const bindingsOf = (syntax: Syntax, file: SourceFile): Bindings =>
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

const pathOf = (syntax: Syntax, bindings: Bindings, expression: Node): Option.Option<Path> => {
  if (syntax.isIdentifier(expression)) return Record.get(bindings, expression.text);
  return syntax.isPropertyAccessExpression(expression)
    ? Option.map(pathOf(syntax, bindings, expression.expression), (path) => [
        ...path,
        expression.name.text,
      ])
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
const isLiteral = (syntax: Syntax, node: Node): node is Text =>
  syntax.isStringLiteral(node) || syntax.isNoSubstitutionTemplateLiteral(node);

const literalAt = (
  syntax: Syntax,
  nodes: ReadonlyArray<Node>,
  index: number,
): Option.Option<Text> => Option.filter(Array.get(nodes, index), (node) => isLiteral(syntax, node));

const propertiesAt = (
  syntax: Syntax,
  nodes: ReadonlyArray<Node>,
  index: number,
): ReadonlyArray<PropertyAssignment> =>
  Option.match(
    Option.filter(Array.get(nodes, index), (node) => syntax.isObjectLiteralExpression(node)),
    {
      onNone: () => [],
      onSome: (object) =>
        Array.filter(object.properties, (node) => syntax.isPropertyAssignment(node)),
    },
  );

/** The parameters named in `Message.make`'s options. */
const paramsOf = (syntax: Syntax, call: CallExpression): ReadonlyArray<string> =>
  Array.flatMap(propertiesAt(syntax, call.arguments, 1), (property) =>
    syntax.isIdentifier(property.name) && property.name.text === "params"
      ? Array.filterMap(propertiesAt(syntax, [property.initializer], 0), ({ name }) =>
          syntax.isIdentifier(name) || syntax.isStringLiteral(name)
            ? Result.succeed(name.text)
            : Result.failVoid,
        )
      : [],
  );

const messagesIn = (
  syntax: Syntax,
  file: SourceFile,
  bindings: Bindings,
  call: CallExpression,
): ReadonlyArray<Embedded> => {
  const callee = Option.map(pathOf(syntax, bindings, call.expression), Array.join("."));
  if (Option.contains(callee, "Message.make")) {
    return Array.map(Option.toArray(literalAt(syntax, call.arguments, 0)), (literal) =>
      embed(file, literal, { locale: Option.none(), params: paramsOf(syntax, call) }),
    );
  }
  if (!Option.exists(callee, (name) => /^Translation\.(?:make|partial)$/.test(name))) return [];
  const locale = Option.map(literalAt(syntax, call.arguments, 1), ({ text }) => text);
  return Array.filterMap(propertiesAt(syntax, call.arguments, 2), ({ initializer }) =>
    isLiteral(syntax, initializer)
      ? Result.succeed(embed(file, initializer, { locale, params: [] }))
      : Result.failVoid,
  );
};

/** Every message text in a file, in order. */
export const embedded = (syntax: Syntax, file: SourceFile): ReadonlyArray<Embedded> => {
  const bindings = bindingsOf(syntax, file);
  if (Record.isEmptyReadonlyRecord(bindings)) return [];
  const found = Array.empty<Embedded>();
  const visit = (node: Node): void => {
    if (syntax.isCallExpression(node)) {
      found.push(...messagesIn(syntax, file, bindings, node));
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
