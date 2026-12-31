/**
 * Type-checks the pages' TypeScript and JavaScript samples: writes each as a
 * module under `.samples/<page>/`, over the output the web target generates
 * for the messages in `samples/`, for `tsc` to check.
 *
 * - A sample whose first line names a file (`// src/l10n.ts`) goes there, so
 *   others on its page can import it.
 * - An HTML comment that starts `<!-- sample` just before a sample holds what
 *   the page leaves out, such as imports. The sample goes at its end, or
 *   where it says `// sample`.
 * - A line `// ...` stands for `...rest,`, which the comment declares.
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as String from "effect/String";

export interface Sample {
  /** The module's path in its page's directory. */
  readonly file: string;
  readonly code: string;
}

const pattern =
  /(?:<!-- sample\n(?<context>[\s\S]*?)^ *-->\s*)?^(?<indent> *)```(?:ts|js)\n(?<body>[\s\S]*?)^\k<indent>```$/gm;

const slot = "// sample\n";

const place = (context: string, body: string): string => {
  const code = String.replaceAll(/^( *)\/\/ \.\.\.$/gm, "$1...rest,")(body);
  return String.includes(slot)(context) ? context.replace(slot, () => code) : `${context}${code}`;
};

/** A page's samples, in order. */
export const samples = (markdown: string): ReadonlyArray<Sample> =>
  Array.map(Array.fromIterable(markdown.matchAll(pattern)), ({ groups }, index) => {
    const body = groups?.["body"] ?? "";
    const named = Option.flatMap(String.match(/^\/\/ ([\w./+-]+\.[jt]s)\b/)(body), Array.get(1));
    return {
      file: Option.getOrElse(named, () => `sample-${index + 1}.ts`),
      code: place(groups?.["context"] ?? "", body),
    };
  });

/** Writes every page's samples from `docs` to `<docs>/.samples`. */
export const write = Effect.fn("Samples.write")(function* (docs: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const out = path.join(docs, ".samples");
  yield* fs.remove(out, { recursive: true, force: true });
  const pages = Array.filter(yield* fs.readDirectory(docs), String.endsWith(".md"));
  yield* Effect.forEach(
    pages,
    (page) =>
      Effect.gen(function* () {
        const directory = path.join(out, path.basename(page, ".md"));
        yield* Effect.forEach(
          samples(yield* fs.readFileString(path.join(docs, page))),
          ({ file, code }) =>
            Effect.gen(function* () {
              const target = path.join(directory, file);
              yield* fs.makeDirectory(path.dirname(target), { recursive: true });
              // Two samples of one file would hide the first from the check.
              yield* fs.writeFileString(target, code, { flag: "wx" });
            }),
          { concurrency: 1, discard: true },
        );
      }),
    { concurrency: "unbounded", discard: true },
  );
});
