// Compiles messages from MessageFormat sources with the web target, writes
// the output to a temporary directory and imports it, for the tests.
import type * as Target from "@thomasfosterau/effect-l10n/compiler/Target";
import * as Testing from "@thomasfosterau/effect-l10n/compiler/Testing";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as R from "effect/Record";
import * as Schema from "effect/Schema";
import { type Options, targetFor } from "../WebTarget";

/** A formatted part, as the emitted `.parts()` returns it. */
export type Part = R.ReadonlyRecord<string, unknown>;

/** A compiled message, as the emitted module exports it. */
export interface Compiled {
  (params?: R.ReadonlyRecord<string, unknown>, options?: R.ReadonlyRecord<string, unknown>): string;
  readonly parts: (
    params?: R.ReadonlyRecord<string, unknown>,
    options?: R.ReadonlyRecord<string, unknown>,
  ) => ReadonlyArray<Part>;
}

export class ImportFailed extends Schema.TaggedError<
  ImportFailed,
  { readonly brand: unique symbol }
>()("ImportFailed", { file: Schema.String, cause: Schema.Unknown }) {}

/** Compiles messages with the given options to the web target's files. */
export const emit = Effect.fn("emit")(function* (
  sources: ReadonlyArray<Testing.Source>,
  options: typeof Options.Encoded = {},
  settings: Testing.Settings = {},
) {
  return yield* Testing.emit(targetFor(options), options, sources, settings);
});

/** Writes a file tree to a fresh temporary directory, returning its path. */
export const writeTree = Effect.fn("writeTree")(function* (files: Target.FileTree) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const dir = yield* fs.makeTempDirectoryScoped();
  yield* Effect.forEach(
    R.toEntries(files),
    ([file, text]) =>
      fs
        .makeDirectory(path.dirname(path.join(dir, file)), { recursive: true })
        .pipe(Effect.andThen(fs.writeFileString(path.join(dir, file), text))),
    { concurrency: 1, discard: true },
  );
  return dir;
});

/** Imports an emitted module. */
export const importFrom = <A>(file: string) =>
  Effect.tryPromise({
    try: (): Promise<A> => import(/* @vite-ignore */ file),
    catch: (cause) => new ImportFailed({ file, cause }),
  });

/** Compiles, writes and imports the messages barrel. */
export const load = Effect.fn("load")(function* (
  sources: ReadonlyArray<Testing.Source>,
  options: typeof Options.Encoded = {},
  settings: Testing.Settings = {},
) {
  const path = yield* Path.Path;
  const dir = yield* writeTree(yield* emit(sources, options, settings));
  const messages = yield* importFrom<R.ReadonlyRecord<string, Compiled>>(
    path.join(dir, "messages.js"),
  );
  return { dir, messages };
});
