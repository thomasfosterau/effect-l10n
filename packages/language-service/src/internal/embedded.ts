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
import type ts from "typescript";
import { offsetsOf } from "./literal";

/** The TypeScript the editor runs, which hands itself to the plugin. */
export type TypeScript = typeof ts;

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

const bindingsOf = (typescript: TypeScript, file: ts.SourceFile): Bindings =>
  Record.fromEntries(
    Array.flatMap(file.statements, (statement): ReadonlyArray<readonly [string, Path]> => {
      if (
        !typescript.isImportDeclaration(statement) ||
        !typescript.isStringLiteral(statement.moduleSpecifier)
      ) {
        return [];
      }
      const bindings = statement.importClause?.namedBindings;
      return Option.match(moduleOf(statement.moduleSpecifier.text), {
        onNone: () => [],
        onSome: (path) => {
          if (bindings === undefined) return [];
          return typescript.isNamespaceImport(bindings)
            ? [[bindings.name.text, path]]
            : Array.map(bindings.elements, (element) => [
                element.name.text,
                [...path, (element.propertyName ?? element.name).text],
              ]);
        },
      });
    }),
  );

const pathOf = (
  typescript: TypeScript,
  bindings: Bindings,
  expression: ts.Expression,
): Option.Option<Path> => {
  if (typescript.isIdentifier(expression)) return Record.get(bindings, expression.text);
  return typescript.isPropertyAccessExpression(expression)
    ? Option.map(pathOf(typescript, bindings, expression.expression), (path) => [
        ...path,
        expression.name.text,
      ])
    : Option.none();
};

const embed = (
  file: ts.SourceFile,
  node: ts.StringLiteralLike,
  about: Pick<Embedded, "locale" | "params">,
): Embedded => {
  const start = node.getStart(file) + 1;
  // A string being typed may have no closing quote yet.
  const closed = node.end > start && file.text[node.end - 1] === file.text[start - 1];
  const end = closed ? node.end - 1 : node.end;
  return { text: node.text, start, end, offsets: offsetsOf(file.text.slice(start, end)), ...about };
};

const literalAt = (
  typescript: TypeScript,
  nodes: ReadonlyArray<ts.Expression>,
  index: number,
): Option.Option<ts.StringLiteralLike> =>
  Option.filter(Array.get(nodes, index), typescript.isStringLiteralLike);

const propertiesAt = (
  typescript: TypeScript,
  nodes: ReadonlyArray<ts.Expression>,
  index: number,
): ReadonlyArray<ts.PropertyAssignment> =>
  Option.match(Option.filter(Array.get(nodes, index), typescript.isObjectLiteralExpression), {
    onNone: () => [],
    onSome: (object) => Array.filter(object.properties, typescript.isPropertyAssignment),
  });

/** The parameters named in `Message.make`'s options. */
const paramsOf = (typescript: TypeScript, call: ts.CallExpression): ReadonlyArray<string> =>
  Array.flatMap(propertiesAt(typescript, call.arguments, 1), (property) =>
    typescript.isIdentifier(property.name) && property.name.text === "params"
      ? Array.filterMap(propertiesAt(typescript, [property.initializer], 0), ({ name }) =>
          typescript.isIdentifier(name) || typescript.isStringLiteral(name)
            ? Result.succeed(name.text)
            : Result.failVoid,
        )
      : [],
  );

const messagesIn = (
  typescript: TypeScript,
  file: ts.SourceFile,
  bindings: Bindings,
  call: ts.CallExpression,
): ReadonlyArray<Embedded> => {
  const callee = Option.map(pathOf(typescript, bindings, call.expression), Array.join("."));
  if (Option.contains(callee, "Message.make")) {
    return Array.map(Option.toArray(literalAt(typescript, call.arguments, 0)), (literal) =>
      embed(file, literal, { locale: Option.none(), params: paramsOf(typescript, call) }),
    );
  }
  if (!Option.exists(callee, (name) => /^Translation\.(?:make|partial)$/.test(name))) return [];
  const locale = Option.map(literalAt(typescript, call.arguments, 1), ({ text }) => text);
  return Array.filterMap(propertiesAt(typescript, call.arguments, 2), ({ initializer }) =>
    typescript.isStringLiteralLike(initializer)
      ? Result.succeed(embed(file, initializer, { locale, params: [] }))
      : Result.failVoid,
  );
};

/** Every message text in a file, in order. */
export const embedded = (typescript: TypeScript, file: ts.SourceFile): ReadonlyArray<Embedded> => {
  const bindings = bindingsOf(typescript, file);
  if (Record.isEmptyReadonlyRecord(bindings)) return [];
  const found = Array.empty<Embedded>();
  const visit = (node: ts.Node): void => {
    if (typescript.isCallExpression(node)) {
      found.push(...messagesIn(typescript, file, bindings, node));
    }
    typescript.forEachChild(node, visit);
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
