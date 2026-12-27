// Imports a module of `src/runtime` as the text the target emits:
// `import * as internal from "./internal.ts?emitted"` has its `code` and `declarations`,
// its JavaScript and its `.d.ts`, both made from the one source.
import * as Arr from "effect/Array";
import * as R from "effect/Record";
import ts from "typescript";
import type { Plugin } from "vite-plus";

const suffix = "?emitted";

const options: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  verbatimModuleSyntax: true,
  isolatedDeclarations: true,
  strict: true,
};

const isImport = (node: ts.Statement): node is ts.ImportDeclaration => ts.isImportDeclaration(node);

/** The name of the constant a statement declares, or none. */
const nameOf = (node: ts.Statement): string => {
  if (!ts.isVariableStatement(node)) return "";
  const name = node.declarationList.declarations[0]?.name;
  return name !== undefined && ts.isIdentifier(name) ? name.text : "";
};

/**
 * The source without its imports, which the target writes, and with only its
 * `$` constants and its types exported: the others are exported only for the
 * modules here to share.
 */
const emittedPart = (path: string, source: string): string => {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.ES2022, true);
  const cuts = file.statements.flatMap((node): ReadonlyArray<readonly [number, number]> => {
    // From the start of the text, so the file's own comment goes too.
    if (isImport(node)) return [[node.getFullStart(), node.getEnd()]];
    const name = nameOf(node);
    const modifier = ts.isVariableStatement(node)
      ? node.modifiers?.find((m) => m.kind === ts.SyntaxKind.ExportKeyword)
      : undefined;
    return modifier === undefined || name === "" || name.startsWith("$")
      ? []
      : [[modifier.getStart(), modifier.getEnd() + 1]];
  });
  return cuts.reduceRight((text, [from, to]) => text.slice(0, from) + text.slice(to), source);
};

const withoutEmptyExport = (text: string): string => text.replace(/^export \{\};\n/m, "").trim();

export const embed = (): Plugin => ({
  name: "effect-l10n:emitted",
  enforce: "pre",
  async resolveId(id, importer) {
    if (!id.endsWith(suffix)) return null;
    const found = await this.resolve(id.slice(0, -suffix.length), importer, { skipSelf: true });
    return found === null ? null : `${found.id}${suffix}`;
  },
  load(id) {
    if (!id.endsWith(suffix)) return null;
    const path = id.slice(0, -suffix.length);
    this.addWatchFile(path);
    const source = emittedPart(path, ts.sys.readFile(path) ?? this.error(`cannot read ${path}`));
    const compilerOptions = options;
    const code = ts.transpileModule(source, { fileName: path, compilerOptions });
    const declared = ts.transpileDeclaration(source, {
      fileName: path,
      compilerOptions,
      reportDiagnostics: true,
    });
    const problems = declared.diagnostics ?? [];
    if (Arr.isReadonlyArrayNonEmpty(problems)) {
      this.error(
        problems.map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n")).join("\n"),
      );
    }
    const texts = { code: code.outputText, declarations: declared.outputText };
    return {
      code: R.toEntries(texts)
        .map(
          ([name, text]) => `export const ${name} = ${JSON.stringify(withoutEmptyExport(text))};\n`,
        )
        .join(""),
      moduleType: "js",
      map: null,
    };
  },
});
