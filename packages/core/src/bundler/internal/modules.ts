// The project's loaded modules, each with the files it is made of, so that
// an edit to one of those loads it again.
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import { type Exports, ModuleLoader, type ModuleLoadError } from "../../ModuleLoader";

/** A module that was run, or why it couldn't be. */
export interface Loaded {
  readonly exports: Result.Result<Exports, ModuleLoadError>;
  /** The module's file and those it imports, as far as they are known. */
  readonly files: ReadonlyArray<string>;
}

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
    HashMap.filter(({ files }) => !Array.contains(files, file)),
  );

/** The module loader over `cache`; a module that fails to load isn't kept. */
export const layer = (
  cache: Cache,
  importModule: (file: string) => Effect.Effect<Loaded>,
): Layer.Layer<ModuleLoader> =>
  Layer.succeed(ModuleLoader, {
    load: Effect.fnUntraced(function* (file: string) {
      const cached = HashMap.get(yield* Ref.get(cache.modules), file);
      if (Option.isSome(cached)) return yield* Effect.fromResult(cached.value.exports);
      const loaded = yield* importModule(file);
      yield* Ref.update(cache.files, HashSet.union(HashSet.fromIterable(loaded.files)));
      if (Result.isSuccess(loaded.exports)) {
        yield* Ref.update(cache.modules, HashMap.set(file, loaded));
      }
      return yield* Effect.fromResult(loaded.exports);
    }),
  });
