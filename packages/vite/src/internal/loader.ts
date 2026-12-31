// Loads the project's modules with Vite's module runner instead of the
// runtime's `import()`: it runs TypeScript on any Node version, and says
// which files each module imports, so an edit to one loads it again.
import type { Loaded } from "@thomasfosterau/effect-l10n/bundler/Session";
import { type Exports, ModuleLoadError } from "@thomasfosterau/effect-l10n/ModuleLoader";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { normalizePath, runnerImport } from "vite";

const isLocated = Schema.is(
  Schema.Struct({ loc: Schema.Struct({ line: Schema.Int, column: Schema.Int }) }),
);

const failure = (file: string, cause: unknown): ModuleLoadError => {
  const details =
    Predicate.hasProperty(cause, "message") && Predicate.isString(cause.message)
      ? cause.message
      : String(cause);
  return isLocated(cause)
    ? new ModuleLoadError({ file, details, line: cause.loc.line, column: cause.loc.column })
    : new ModuleLoadError({ file, details });
};

/** Runs a module's file, and those it imports, afresh. */
export const importModule = (file: string): Effect.Effect<Loaded> =>
  Effect.tryPromise({
    try: () => runnerImport<Exports>(file, { logLevel: "silent" }),
    catch: (cause) => failure(file, cause),
  }).pipe(
    Effect.match({
      onFailure: (error): Loaded => ({
        exports: Result.fail(error),
        files: [normalizePath(file)],
      }),
      onSuccess: ({ module, dependencies }): Loaded => ({
        exports: Result.succeed(module),
        files: Array.map([file, ...dependencies], (path) => normalizePath(path)),
      }),
    }),
  );
