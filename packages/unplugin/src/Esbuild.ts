/**
 * The esbuild plugin: compiles the project's messages when a build starts,
 * and again in watch mode as its catalogs, translations and config are
 * edited. The app imports the output from disk or as virtual modules.
 *
 * It uses esbuild's own plugin API, since unplugin's has no way to report
 * errors before a build or to watch a directory.
 *
 * @since 0.3.0
 */
import * as VirtualModules from "@thomasfosterau/effect-l10n/bundler/VirtualModules";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as MutableRef from "effect/MutableRef";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import type { BuildOptions, OnResolveResult, PartialMessage, Plugin } from "esbuild";
import * as Project from "./internal/project";

export type { Options } from "./internal/project";

const messages = (text: Option.Option<string>): Array<PartialMessage> =>
  Option.toArray(Option.map(text, (found) => ({ text: found })));

const escape = (text: string) =>
  text.replaceAll(/[\\^$+?.()|[\]{}]/g, "\\$&").replaceAll("*", ".*");

/** Marks the plugin's own request, which it leaves to esbuild. */
const resolving = Symbol(Project.name);

/**
 * What an entry point's import path matches. esbuild asks about each import
 * the filter matches, so it is narrower than every path.
 */
const entryFilter = ({ entryPoints = [] }: BuildOptions): RegExp => {
  const paths = globalThis.Array.isArray(entryPoints)
    ? Array.map(entryPoints, (entry) => (Predicate.isString(entry) ? entry : entry.in))
    : Record.values(entryPoints);
  const names = Array.map(paths, (path) => escape(path.replace(/^.*[\\/]/, "")));
  return new RegExp(`(?:^|[\\\\/])(?:${Array.join(names, "|")})$`);
};

const resolve = ({ path, importer }: { path: string; importer: string }) =>
  Option.getOrUndefined(
    Option.map(VirtualModules.resolve(path, Option.some(importer)), (id) => ({
      path: id,
      namespace: Project.name,
    })),
  );

/**
 * The plugin for the project `options` describe.
 *
 * ```js
 * import { effectL10n } from "@thomasfosterau/effect-l10n-unplugin/Esbuild";
 * import { build } from "esbuild";
 *
 * await build({
 *   entryPoints: ["src/main.ts"],
 *   bundle: true,
 *   outdir: "dist",
 *   plugins: [effectL10n({ output: "virtual" })],
 * });
 * ```
 *
 * A build with errors in its messages fails. In watch mode the last output
 * stays until they are fixed.
 *
 * @category constructors
 * @since 0.3.0
 */
export const effectL10n = (options: Project.Options = {}): Plugin => ({
  name: Project.name,
  async setup(build) {
    const root = build.initialOptions.absWorkingDir ?? process.cwd();
    const project = await Project.run(Project.make(options, root));
    const last = MutableRef.make(Option.none<Project.Built>());
    const watched = (): Pick<OnResolveResult, "watchFiles" | "watchDirs"> =>
      Option.match(MutableRef.get(last), {
        onNone: () => ({}),
        onSome: ({ files, directories }) => ({
          watchFiles: [...files],
          watchDirs: [...directories],
        }),
      });

    build.onStart(async () => {
      const built = await Project.run(project.refresh);
      MutableRef.set(last, Option.some(built));
      return { errors: messages(built.error), warnings: messages(built.warning) };
    });

    // Only what a plugin resolves or loads can name files to watch, so an
    // entry point is resolved as it would have been, with them.
    build.onResolve(
      { filter: entryFilter(build.initialOptions) },
      async ({ path, kind, importer, namespace, resolveDir, pluginData }) => {
        if (kind !== "entry-point" || pluginData === resolving) return undefined;
        const found = await build.resolve(path, {
          kind,
          importer,
          namespace,
          resolveDir,
          pluginData: resolving,
        });
        const { errors, warnings, ...resolved } = found;
        return Array.isArrayEmpty(errors)
          ? { ...resolved, warnings, ...watched() }
          : { errors, warnings };
      },
    );

    if (!Project.isVirtual(options)) return;

    build.onResolve({ filter: new RegExp(`^${VirtualModules.prefix}`) }, resolve);
    build.onResolve({ filter: /^\.\.?\//, namespace: Project.name }, resolve);
    build.onLoad({ filter: /.*/, namespace: Project.name }, async ({ path }) => {
      const file = Option.getOrElse(VirtualModules.fileOf(path), () => path);
      const contents = await Project.run(Effect.result(project.module(file)));
      return Result.match(contents, {
        onFailure: ({ details }) => ({ errors: [{ text: details }], ...watched() }),
        onSuccess: (code) => ({ contents: code, loader: "js" as const, ...watched() }),
      });
    });
  },
});
