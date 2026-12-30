/**
 * The API reference: a page per module of the authoring API, from the doc
 * comments and declarations its build emits.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as R from "effect/Record";
import * as Str from "effect/String";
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
  Arr.some(ts.getModifiers(statement) ?? [], (m) => m.kind === ts.SyntaxKind.ExportKeyword);

/** The names a statement declares: a declaration's own is its first identifier. */
const namesOf = (statement: ts.Statement): ReadonlyArray<string> =>
  ts.isVariableStatement(statement)
    ? Arr.map(statement.declarationList.declarations, (d) => d.name.getText())
    : Option.toArray(
        Option.map(Arr.findFirst(statement.getChildren(), ts.isIdentifier), (name) => name.text),
      );

/** A comment's text, with its links as code. */
const textOf = (comment: ts.JSDoc["comment"]): string =>
  Str.replaceAll(/\{@link\s+([^}\s]+)[^}]*\}/g, "`$1`")(ts.getTextOfJSDocComment(comment) ?? "");

const docOf = (statement: ts.Statement): Option.Option<ts.JSDoc> =>
  Arr.last(Arr.filter(ts.getJSDocCommentsAndTags(statement), ts.isJSDoc));

const categoryOf = (doc: ts.JSDoc): string =>
  Option.match(
    Arr.findFirst(doc.tags ?? [], (tag) => tag.tagName.text === "category"),
    { onNone: () => "other", onSome: (tag) => textOf(tag.comment) },
  );

const codeOf = (statement: ts.Statement): string =>
  Str.replace(/^(?:export )?(?:declare )?/, "")(statement.getText());

const entriesOf = ({ statements }: { readonly statements: ReadonlyArray<ts.Statement> }) => {
  // The compiler emits a class's `extends` clause as a constant of its own.
  const bases = R.fromEntries(
    Arr.flatMap(statements, (statement) =>
      Arr.map(
        Arr.filter(namesOf(statement), Str.endsWith("_base")),
        (name) => [name, codeOf(statement)] as const,
      ),
    ),
  );
  const exported: ReadonlyArray<ts.Statement> = Arr.filter(statements, isExported);
  return Arr.flatMap(exported, (statement) =>
    Arr.map(namesOf(statement), (name): Entry => ({
      name,
      category: Option.match(docOf(statement), { onNone: () => "other", onSome: categoryOf }),
      doc: Option.match(docOf(statement), { onNone: () => "", onSome: (d) => textOf(d.comment) }),
      code: Arr.join([...Option.toArray(R.get(bases, `${name}_base`)), codeOf(statement)], "\n\n"),
    })),
  );
};

const heading = (category: string): string => Str.capitalize(Str.replaceAll("-", " ")(category));

/** One name's section: a type and a value of the same name share it. */
const section = (entries: Arr.NonEmptyReadonlyArray<Entry>): string =>
  Arr.join(
    [
      `### ${entries[0].name}`,
      ...Arr.filter(
        Arr.map(entries, (entry) => entry.doc),
        Str.isNonEmpty,
      ),
      `\`\`\`ts\n${Arr.join(
        Arr.map(entries, (entry) => entry.code),
        "\n\n",
      )}\n\`\`\``,
    ],
    "\n\n",
  );

const parse = (name: string, text: string) =>
  ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);

/** The module's own comment, which its declarations leave out. */
const introduction = (source: string): string =>
  Option.match(Str.match(/^\/\*\*[\s\S]*?\*\//)(source), {
    onNone: () => "",
    onSome: ([comment]) =>
      Option.match(
        Option.flatMap(Arr.head(parse("module.ts", `${comment}\nlet module;`).statements), docOf),
        { onNone: () => "", onSome: (doc) => textOf(doc.comment) },
      ),
  });

/** A module's page, in Markdown. */
export const page = (name: string, source: string, declarations: string): string => {
  const entries = entriesOf(parse(`${name}.d.ts`, declarations));
  const categories = R.toEntries(Arr.groupBy(entries, (entry) => entry.category));
  return Arr.join(
    [
      `# ${name}`,
      "::: v-pre",
      introduction(source),
      `\`\`\`ts\nimport * as ${name} from "@thomasfosterau/effect-l10n/${name}";\n\`\`\``,
      ...Arr.flatMap(categories, ([category, members]) => [
        `## ${heading(category)}`,
        ...Arr.map(R.values(Arr.groupBy(members, (entry) => entry.name)), section),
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
