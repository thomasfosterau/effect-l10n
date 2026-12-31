/**
 * Loads TypeScript modules (the config and catalogs) at build time. The
 * default layer uses the runtime's own `import()`, so it needs a runtime
 * that runs TypeScript: Node 22.18 or later, Bun, Deno, or Vite's module
 * runner. A module is loaded again once its file changes; the modules it
 * imports are not, so the CLI's `watch` runs each build in a new process.
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import type * as Record from "effect/Record";
import * as Schema from "effect/Schema";

/**
 * A module failed to load or evaluate. `line` and `column` point into it
 * when the runtime said where.
 *
 * @category errors
 * @since 0.1.0
 */
export class ModuleLoadError extends Schema.TaggedError<
  ModuleLoadError,
  { readonly brand: unique symbol }
>()("ModuleLoadError", {
  file: Schema.String,
  details: Schema.String,
  line: Schema.optionalKey(Schema.Int),
  column: Schema.optionalKey(Schema.Int),
}) {
  /** effect-l10n's name for this error. */
  readonly code = "module-load-error";
  override get message(): string {
    const at = this.line === undefined ? "" : `:${this.line}:${this.column ?? 0}`;
    return `${this.file}${at}: ${this.details}`;
  }
}

/**
 * A module's exports, by name.
 *
 * @category models
 * @since 0.1.0
 */
export type Exports = Record.ReadonlyRecord<string, unknown>;

/**
 * The module loader service.
 *
 * @category services
 * @since 0.1.0
 */
export class ModuleLoader extends Context.Service<
  ModuleLoader,
  { readonly load: (file: string) => Effect.Effect<Exports, ModuleLoadError> }
>()("@thomasfosterau/effect-l10n/ModuleLoader") {
  /**
   * Loads with the runtime's `import()`, resolving paths with `Path`. The
   * URL carries the file's modification time, so the runtime's module cache
   * returns a module again only while its file is unchanged.
   */
  static readonly layer: Layer.Layer<ModuleLoader, never, Path.Path | FileSystem.FileSystem> =
    Layer.effect(
      ModuleLoader,
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const fs = yield* FileSystem.FileSystem;

        const version = (file: string) =>
          fs.stat(file).pipe(
            Effect.map((info) =>
              Option.match(info.mtime, {
                onNone: () => "",
                onSome: (date) => `?v=${date.getTime()}`,
              }),
            ),
            Effect.orElseSucceed(() => ""),
          );
        return {
          load: (file) =>
            Effect.all([path.toFileUrl(path.resolve(file)), version(path.resolve(file))], {
              concurrency: 1,
            }).pipe(
              Effect.mapError((error) => new ModuleLoadError({ file, details: error.message })),
              Effect.flatMap(([url, value]) => importUrl(file, `${url.href}${value}`)),
            ),
        };
      }),
    );
}

/**
 * Loads `url`, the module in `file`, with the runtime's `import()`. A URL it
 * has loaded before gives the same module again; a query makes a new one.
 *
 * @category loading
 * @since 0.3.0
 */
export const importUrl = (file: string, url: string): Effect.Effect<Exports, ModuleLoadError> =>
  Effect.tryPromise({
    try: (): Promise<Exports> => import(/* @vite-ignore */ url),
    catch: (cause) =>
      Predicate.hasProperty(cause, "message") && Predicate.isString(cause.message)
        ? loadError(
            file,
            cause.message,
            Predicate.hasProperty(cause, "stack") && Predicate.isString(cause.stack)
              ? cause.stack
              : "",
          )
        : loadError(file, String(cause), ""),
  });

/** The runtime's error, with the position it gives in `file` if any. */
const loadError = (file: string, details: string, stack: string): ModuleLoadError => {
  const position = Option.flatMap(
    Array.findFirst(stack.split("\n"), (line) => line.includes(file)),
    (line) => Option.fromNullishOr(/:(\d+):(\d+)\)?$/.exec(line)),
  );
  return Option.match(position, {
    onNone: () => new ModuleLoadError({ file, details }),
    onSome: ([, line, column]) =>
      new ModuleLoadError({ file, details, line: Number(line), column: Number(column) }),
  });
};
