/**
 * The Next.js config helper: compiles the project's messages when `next build`
 * or `next dev` starts, and again in development as its catalogs,
 * translations and config are edited. The output is files on disk, which
 * Turbopack and webpack both watch, since Turbopack has no plugins.
 *
 * @since 0.3.0
 */
import * as Array from "effect/Array";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import type { NextConfig } from "next";
import * as Project from "./internal/project";

/**
 * How the helper finds the project, as the plugins' options do. There is no
 * `output`: it is always on disk.
 *
 * - `cwd`: the project's directory, relative to the directory Next.js runs
 *   in, which it is by default.
 *
 * @category options
 * @since 0.3.0
 */
export type Options = Omit<Project.Options, "output" | "declarations">;

/**
 * A Next.js config, or a function that makes one.
 *
 * @category models
 * @since 0.3.0
 */
export type Config =
  | NextConfig
  | ((phase: string, context: { defaultConfig: NextConfig }) => NextConfig | Promise<NextConfig>);

export { MessagesError } from "./internal/project";

// The values of `next/constants`, whose module can't be imported from an ES
// module without its extension.
const developing = "phase-development-server";
const isBuilding = (phase: string) =>
  phase === "phase-production-build" || phase === "phase-analyze";

/**
 * Set to the project's directory once this process has taken charge of it.
 * Next.js loads its config again in each process it starts, and those
 * inherit it.
 */
const claim = "EFFECT_L10N_NEXT";

const report = ({ error, warning }: Project.Built) =>
  Effect.andThen(
    Option.match(error, {
      onNone: () => Effect.void,
      onSome: (text) => Console.error(`[${Project.name}] ${text}`),
    }),
    Option.match(warning, {
      onNone: () => Effect.void,
      onSome: (text) => Console.warn(`[${Project.name}] ${text}`),
    }),
  );

const directoriesOf = (built: Project.Built) =>
  Effect.map(Effect.service(Path.Path), (path) => {
    const parents = Array.map(
      Array.filter(built.files, (file) => !file.includes("/node_modules/")),
      (file) => path.dirname(file),
    );
    return {
      whole: Array.sort(Array.dedupe(built.directories), Order.String),
      shallow: Array.sort(Array.difference(Array.dedupe(parents), built.directories), Order.String),
    };
  });

/** An element once a directory is watched, then one for each change in it. */
const watch = (directory: string, recursive: boolean) =>
  Stream.callback<undefined, never, FileSystem.FileSystem>((queue) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      yield* fs
        .watch(directory, { recursive, onReady: () => Queue.offerUnsafe(queue, undefined) })
        .pipe(
          Stream.runForEach(() => Queue.offer(queue, undefined)),
          // Such as a translations directory that isn't there yet.
          Effect.ignore,
          Effect.forkScoped,
        );
    }),
  );

/**
 * Builds the project again as what it is made of changes, until that is in
 * other directories than the ones watched, and gives that last build.
 */
const follow = Effect.fnUntraced(function* (project: Project.Project, built: Project.Built) {
  const directories = yield* directoriesOf(built);
  const last = yield* Ref.make(built);
  yield* Stream.mergeAll(
    [
      ...Array.map(directories.whole, (directory) => watch(directory, true)),
      ...Array.map(directories.shallow, (directory) => watch(directory, false)),
    ],
    { concurrency: "unbounded" },
  ).pipe(
    Stream.debounce("50 millis"),
    Stream.mapEffect(() => project.refresh),
    Stream.tap((next) =>
      Effect.flatMap(Ref.getAndSet(last, next), (before) =>
        Equal.equals([before.error, before.warning], [next.error, next.warning])
          ? Effect.void
          : report(next),
      ),
    ),
    Stream.mapEffect(directoriesOf),
    Stream.takeWhile((found) => Equal.equals(found, directories)),
    Stream.runDrain,
  );
  return yield* Ref.get(last);
});

/** Follows the project for as long as the dev server runs. */
const followFrom = (project: Project.Project, built: Project.Built) =>
  Effect.flatMap(Ref.make(built), (last) =>
    Ref.get(last).pipe(
      Effect.flatMap((current) => follow(project, current)),
      Effect.flatMap((next) => Ref.set(last, next)),
      Effect.forever,
      Effect.forkDetach,
      Effect.asVoid,
    ),
  );

const start = Effect.fnUntraced(function* (options: Options, phase: string) {
  const project = yield* Project.make({ ...options, output: "disk" }, process.cwd());
  const built = yield* project.refresh;
  yield* report(built);
  if (phase === developing) return yield* followFrom(project, built);
  return yield* Option.match(built.error, {
    onNone: () => Effect.void,
    onSome: () =>
      Effect.fail(new Project.MessagesError({ details: "the messages have errors, shown above" })),
  });
});
const started = MutableHashMap.empty<string, Promise<void>>();

/** Compiles the project, once however many times Next.js loads its config. */
const compile = (options: Options, phase: string): Promise<void> => {
  const directory = `${process.cwd()}:${options.cwd ?? "."}`;
  const claimed = Option.fromUndefinedOr(process.env[claim]);
  return Option.getOrElse(MutableHashMap.get(started, directory), () => {
    if (Option.contains(claimed, directory)) return Promise.resolve();
    process.env[claim] = directory;
    const running = Project.run(start(options, phase));
    MutableHashMap.set(started, directory, running);
    return running;
  });
};

/**
 * `config`, compiling the project `options` describe before Next.js starts.
 *
 * ```ts
 * // next.config.ts
 * import { withEffectL10n } from "@thomasfosterau/effect-l10n-unplugin/Next";
 *
 * export default withEffectL10n({ reactStrictMode: true });
 * ```
 *
 * `next build` fails if the messages have errors. `next dev` prints them and
 * keeps the last output.
 *
 * @category constructors
 * @since 0.3.0
 */
export const withEffectL10n =
  (config: Config = {}, options: Options = {}) =>
  async (phase: string, context: { defaultConfig: NextConfig }): Promise<NextConfig> => {
    if (phase === developing || isBuilding(phase)) await compile(options, phase);
    return Predicate.isFunction(config) ? config(phase, context) : config;
  };
