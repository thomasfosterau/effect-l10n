/**
 * The API reference: a page per module of the authoring API, from the doc
 * comments and declarations its build emits.
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as String from "effect/String";
import ts from "typescript";

/** The modules `@thomasfosterau/effect-l10n` exports for authoring. */
export const modules = [
  "Message",
  "Mf",
  "Catalog",
  "Locale",
  "Translation",
  "Config",
  "Translator",
  "Project",
  "Diagnostic",
  "Report",
  "Coverage",
] as const;

interface Entry {
  readonly name: string;
  readonly category: string;
  readonly doc: string;
  readonly code: string;
}

const isExported = (statement: ts.Statement): boolean =>
  ts.canHaveModifiers(statement) &&
  Array.some(
    ts.getModifiers(statement) ?? [],
    (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
  );

/** The names a statement declares: a declaration's own is its first identifier. */
const namesOf = (statement: ts.Statement): ReadonlyArray<string> =>
  ts.isVariableStatement(statement)
    ? Array.map(statement.declarationList.declarations, (declaration) => declaration.name.getText())
    : Option.toArray(
        Option.map(Array.findFirst(statement.getChildren(), ts.isIdentifier), (name) => name.text),
      );

/** A comment's text, with its links as code. */
const textOf = (comment: ts.JSDoc["comment"]): string =>
  String.replaceAll(/\{@link\s+([^}\s]+)[^}]*\}/g, "`$1`")(ts.getTextOfJSDocComment(comment) ?? "");

const docOf = (statement: ts.Statement): Option.Option<ts.JSDoc> =>
  Array.last(Array.filter(ts.getJSDocCommentsAndTags(statement), ts.isJSDoc));

const categoryOf = (doc: ts.JSDoc): string =>
  Option.match(
    Array.findFirst(doc.tags ?? [], (tag) => tag.tagName.text === "category"),
    { onNone: () => "other", onSome: (tag) => textOf(tag.comment) },
  );

const codeOf = (statement: ts.Statement): string =>
  String.replace(/^(?:export )?(?:declare )?/, "")(statement.getText());

const entriesOf = ({ statements }: { readonly statements: ReadonlyArray<ts.Statement> }) => {
  // The compiler emits a class's `extends` clause as a constant of its own.
  const bases = Record.fromEntries(
    Array.flatMap(statements, (statement) =>
      Array.map(
        Array.filter(namesOf(statement), String.endsWith("_base")),
        (name) => [name, codeOf(statement)] as const,
      ),
    ),
  );
  const exported: ReadonlyArray<ts.Statement> = Array.filter(statements, isExported);
  return Array.flatMap(exported, (statement) =>
    Array.map(namesOf(statement), (name): Entry => ({
      name,
      category: Option.match(docOf(statement), { onNone: () => "other", onSome: categoryOf }),
      doc: Option.match(docOf(statement), {
        onNone: () => "",
        onSome: (jsDoc) => textOf(jsDoc.comment),
      }),
      code: Array.join(
        [...Option.toArray(Record.get(bases, `${name}_base`)), codeOf(statement)],
        "\n\n",
      ),
    })),
  );
};

const heading = (category: string): string =>
  String.capitalize(String.replaceAll("-", " ")(category));

/** One name's section: a type and a value of the same name share it. */
const section = (entries: Array.NonEmptyReadonlyArray<Entry>): string =>
  Array.join(
    [
      `### ${entries[0].name}`,
      ...Array.filter(
        Array.map(entries, (entry) => entry.doc),
        String.isNonEmpty,
      ),
      `\`\`\`ts\n${Array.join(
        Array.map(entries, (entry) => entry.code),
        "\n\n",
      )}\n\`\`\``,
    ],
    "\n\n",
  );

const parse = (name: string, text: string) =>
  ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);

/** The module's own comment, which its declarations leave out. */
const introduction = (source: string): string =>
  Option.match(String.match(/^\/\*\*[\s\S]*?\*\//)(source), {
    onNone: () => "",
    onSome: ([comment]) =>
      Option.match(
        Option.flatMap(Array.head(parse("module.ts", `${comment}\nlet module;`).statements), docOf),
        { onNone: () => "", onSome: (doc) => textOf(doc.comment) },
      ),
  });

/** A module's page, in Markdown. */
export const page = (name: string, source: string, declarations: string): string => {
  const entries = entriesOf(parse(`${name}.d.ts`, declarations));
  const categories = Record.toEntries(Array.groupBy(entries, (entry) => entry.category));
  return Array.join(
    [
      `# ${name}`,
      "::: v-pre",
      introduction(source),
      `\`\`\`ts\nimport * as ${name} from "@thomasfosterau/effect-l10n/${name}";\n\`\`\``,
      ...Array.flatMap(categories, ([category, members]) => [
        `## ${heading(category)}`,
        ...Array.map(Record.values(Array.groupBy(members, (entry) => entry.name)), section),
      ]),
      ":::",
    ],
    "\n\n",
  );
};

/** Every module's page, from the core package at `core`. */
export const pages = Effect.fn("Api.pages")(function* (core: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return yield* Effect.forEach(
    modules,
    (name) =>
      Effect.map(
        Effect.all(
          [
            fs.readFileString(path.join(core, "src", `${name}.ts`)),
            fs.readFileString(path.join(core, "dist", `${name}.d.ts`)),
          ],
          { concurrency: 2 },
        ),
        ([source, declarations]) => ({
          params: { module: name },
          content: page(name, source, declarations),
        }),
      ),
    { concurrency: "unbounded" },
  );
});
