// What webpack and Rspack share: their compilers have the same hooks, and
// unplugin gives both virtual modules.
import * as VirtualModules from "@thomasfosterau/effect-l10n/bundler/VirtualModules";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as MutableRef from "effect/MutableRef";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as String from "effect/String";
import type { UnpluginOptions } from "unplugin";
import * as Project from "./project";

interface Dependencies {
  readonly add: (path: string) => void;
}

interface Problems {
  readonly push: (error: Error) => void;
}

/** The parts of a compilation the plugin uses. */
interface Compilation {
  readonly fileDependencies: Dependencies;
  readonly contextDependencies: Dependencies;
  readonly errors: Problems;
  readonly warnings: Problems;
  /** webpack's alone. */
  readonly valueCacheVersions?: { readonly set: (key: string, value: string) => void };
}

/**
 * webpack builds a cached module again if a value it depends on has changed.
 * Its code is that value: going by the files the project was built from
 * would miss an edit made between the project's build and the module's.
 * Rspack has no such values, but builds what depends on a file each time it
 * is told that the file changed.
 */
const valueKey = (file: string) => `${Project.name} ${file}`;

interface Hook<Run> {
  readonly tap: (name: string, run: Run) => void;
}

interface AsyncHook {
  readonly tapPromise: (name: string, run: () => Promise<void>) => void;
}

interface ModuleFactory {
  readonly hooks: {
    readonly beforeResolve: Hook<(data: { request: string }) => void>;
  };
}

/** The parts of a compiler the plugin uses. */
interface Compiler {
  readonly context: string;
  readonly hooks: {
    readonly beforeRun: AsyncHook;
    readonly watchRun: AsyncHook;
    readonly thisCompilation: Hook<(compilation: Compilation) => void>;
    readonly normalModuleFactory: Hook<(factory: ModuleFactory) => void>;
  };
}

/**
 * Both bundlers read `virtual:` as a URL's scheme and look for something to
 * fetch it with before they ask a plugin, so the request gets this name first.
 */
const renamed = "effect-l10n-virtual/";

const rename = (request: string) =>
  String.startsWith(VirtualModules.prefix)(request)
    ? `${renamed}${request.slice(VirtualModules.prefix.length)}`
    : request;

const original = (request: string) =>
  String.startsWith(renamed)(request)
    ? `${VirtualModules.prefix}${request.slice(renamed.length)}`
    : request;

/** Under Rspack, unplugin gives a virtual importer's ID with a path separator before it. */
const withoutSeparator = (importer: string) =>
  Option.isSome(VirtualModules.fileOf(importer.slice(1))) ? importer.slice(1) : importer;

/** The findings as an error, without a stack, which would be the plugin's own. */
const problem = (details: string) => {
  const error = new Project.MessagesError({ details });
  error.stack = "";
  return error;
};

/**
 * The plugin for `options`, and what it does to the compiler: builds before
 * each compilation, so that the output is there when a module imports it,
 * then reports what the build found and has the compiler watch what it read.
 */
export const pluginFor = (options: Project.Options) => {
  const current = MutableRef.make(Option.none<Project.Project>());
  const last = MutableRef.make(Option.none<Project.Built>());

  const attach = (compiler: Compiler) => {
    const refresh = () =>
      Project.run(
        Effect.gen(function* () {
          const project = yield* Project.make(options, compiler.context);
          MutableRef.set(current, Option.some(project));
          MutableRef.set(last, Option.some(yield* project.refresh));
        }),
      );
    compiler.hooks.beforeRun.tapPromise(Project.name, refresh);
    compiler.hooks.watchRun.tapPromise(Project.name, refresh);
    compiler.hooks.thisCompilation.tap(Project.name, (compilation) => {
      Option.map(MutableRef.get(last), ({ error, warning, files, directories, output }) => {
        Array.forEach(Record.toEntries(output), ([file, code]) => {
          compilation.valueCacheVersions?.set(valueKey(file), code);
        });
        Array.forEach(files, (file) => compilation.fileDependencies.add(file));
        Array.forEach(directories, (directory) => compilation.contextDependencies.add(directory));
        Option.map(error, (text) => compilation.errors.push(problem(text)));
        Option.map(warning, (text) => compilation.warnings.push(problem(text)));
      });
    });
    if (Project.isVirtual(options)) {
      compiler.hooks.normalModuleFactory.tap(Project.name, (factory) => {
        factory.hooks.beforeResolve.tap(Project.name, (data) => {
          data.request = rename(data.request);
        });
      });
    }
  };

  const virtual: Pick<UnpluginOptions, "resolveId" | "load"> = {
    resolveId: (request, importer) =>
      Option.getOrNull(
        VirtualModules.resolve(
          original(request),
          Option.map(Option.fromUndefinedOr(importer), withoutSeparator),
        ),
      ),
    load: {
      filter: { id: /effect-l10n\// },
      async handler(id) {
        const file = VirtualModules.fileOf(id);
        const project = MutableRef.get(current);
        if (Option.isNone(file) || Option.isNone(project)) return null;
        const code = await Project.run(project.value.module(file.value));
        const context = this.getNativeBuildContext?.();
        if (context?.framework === "webpack") {
          const buildInfo = context.loaderContext?._module?.buildInfo;
          if (buildInfo !== undefined) {
            buildInfo["valueDependencies"] = new Map([[valueKey(file.value), code]]);
          }
        }
        if (context?.framework === "rspack") {
          Option.map(MutableRef.get(last), ({ files, directories }) => {
            Array.forEach(files, (each) => context.loaderContext?.addDependency(each));
            Array.forEach(directories, (each) => context.loaderContext?.addContextDependency(each));
          });
        }
        return code;
      },
    },
  };

  return { attach, hooks: Project.isVirtual(options) ? virtual : {} };
};
