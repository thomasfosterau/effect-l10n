// Loads the project's modules with Vite's module runner instead of the
// runtime's `import()`: it runs TypeScript on any Node version, and says
// which files each module imports, so an edit to one loads it again.
import {
  type Exports,
  ModuleLoader,
  ModuleLoadError,
} from "@thomasfosterau/effect-l10n/ModuleLoader";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { normalizePath, runnerImport } from "vite";

interface Loaded {
  readonly exports: Exports;
  /** The module's file and every file of the project it imports. */
  readonly files: ReadonlyArray<string>;
}

/** The loaded modules, by file. */
export interface Cache {
  readonly modules: Ref.Ref<HashMap.HashMap<string, Loaded>>;
  /** Every file a module has come from, kept when the module is forgotten. */
  readonly files: Ref.Ref<HashSet.HashSet<string>>;
}

export const makeCache: Effect.Effect<Cache> = Effect.all(
  {
    modules: Ref.make(HashMap.empty<string, Loaded>()),
    files: Ref.make(HashSet.empty<string>()),
  },
  { concurrency: 1 },
);

/** Forgets the modules that `file` is part of. */
export const invalidate = (cache: Cache, file: string): Effect.Effect<void> =>
  Ref.update(
    cache.modules,
    HashMap.filter(({ files }) => !Arr.contains(files, file)),
  );

const isLocated = Schema.is(
  Schema.Struct({ loc: Schema.Struct({ line: Schema.Int, column: Schema.Int }) }),
);

const failure = (file: string, cause: unknown): ModuleLoadError => {
  const details =
    P.hasProperty(cause, "message") && P.isString(cause.message) ? cause.message : String(cause);
  return isLocated(cause)
    ? new ModuleLoadError({ file, details, line: cause.loc.line, column: cause.loc.column })
    : new ModuleLoadError({ file, details });
};

const importModule = (file: string): Effect.Effect<Loaded, ModuleLoadError> =>
  Effect.map(
    Effect.tryPromise({
      try: () => runnerImport<Exports>(file, { logLevel: "silent" }),
      catch: (cause) => failure(file, cause),
    }),
    ({ module, dependencies }) => ({
      exports: module,
      files: Arr.map([file, ...dependencies], (path) => normalizePath(path)),
    }),
  );

/** The module loader over `cache`; a module that fails to load isn't kept. */
export const layer = (cache: Cache): Layer.Layer<ModuleLoader> =>
  Layer.succeed(ModuleLoader, {
    load: Effect.fnUntraced(function* (file: string) {
      const cached = HashMap.get(yield* Ref.get(cache.modules), file);
      if (Option.isSome(cached)) return cached.value.exports;
      yield* Ref.update(cache.files, HashSet.add(normalizePath(file)));
      const loaded = yield* importModule(file);
      yield* Ref.update(cache.files, HashSet.union(HashSet.fromIterable(loaded.files)));
      yield* Ref.update(cache.modules, HashMap.set(file, loaded));
      return loaded.exports;
    }),
  });
