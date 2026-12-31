// The project a plugin compiles, and what each bundler is told about it.
import * as Session from "@thomasfosterau/effect-l10n/bundler/Session";
import * as VirtualModules from "@thomasfosterau/effect-l10n/bundler/VirtualModules";
import type { FileTree } from "@thomasfosterau/effect-l10n/compiler/Target";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { importModule } from "./loader";

export const name = "effect-l10n";

/**
 * How a plugin finds the project, and how the app imports its output.
 *
 * - `cwd`: the project's directory, relative to the bundler's own, which it
 *   is by default.
 * - `config`: the config file, `effect-l10n.config.ts` in `cwd` by default.
 * - `target`: the config's target to build, `web` by default. The plugin
 *   leaves the others to the CLI.
 * - `output`: `disk`, the default, writes the files to the config's
 *   `outDir`, as the CLI does. `virtual` writes none of them: import them as
 *   `virtual:effect-l10n/messages.js`, `virtual:effect-l10n/runtime.js` and
 *   so on.
 * - `outDir`: overrides the config's `outDir`, for `disk`.
 * - `declarations`: the file, relative to `cwd`, that the virtual modules'
 *   types are written to: `effect-l10n.d.ts` by default, and none for
 *   `false`. Include it in the app's `tsconfig.json`.
 *
 * @category options
 * @since 0.3.0
 */
export interface Options {
  readonly cwd?: string;
  readonly config?: string;
  readonly target?: string;
  readonly output?: "disk" | "virtual";
  readonly outDir?: string;
  readonly declarations?: string | false;
}

export const isVirtual = (options: Options): boolean => options.output === "virtual";

const settingsOf = (options: Options, root: string): Session.Settings => {
  const { declarations = "effect-l10n.d.ts" } = options;
  return {
    root,
    cwd: options.cwd ?? ".",
    config: options.config ?? "effect-l10n.config.ts",
    target: options.target ?? "web",
    outDir: Option.fromUndefinedOr(options.outDir),
    virtual: isVirtual(options),
    declarations: Option.filter(Option.liftPredicate(declarations, Predicate.isString), () =>
      isVirtual(options),
    ),
  };
};

type Platform = Layer.Success<typeof Session.platform>;

const sessions = MutableHashMap.empty<Session.Settings, Session.Session>();

/**
 * The session for a project. Plugins with the same options share one, so
 * that the client's and the server's compiler, run side by side, don't both
 * write the output.
 */
const sessionOf = (
  options: Options,
  root: string,
): Effect.Effect<Session.Session, never, Platform> =>
  Effect.suspend(() => {
    const settings = settingsOf(options, root);
    return Option.match(MutableHashMap.get(sessions, settings), {
      onSome: Effect.succeed,
      onNone: () =>
        Session.make(settings, importModule).pipe(
          Effect.tap((session) =>
            Effect.sync(() => MutableHashMap.set(sessions, settings, session)),
          ),
        ),
    });
  });

/** What is wrong, as a terminal shows it. */
const textOf = ({ message, frame }: Session.Problem): string =>
  String.isEmpty(frame) ? message : frame.trimEnd();

/** One build of the project, as a bundler reports it. */
export interface Built {
  readonly error: Option.Option<string>;
  readonly warning: Option.Option<string>;
  /** What to watch: files, and directories a file may appear in. */
  readonly files: ReadonlyArray<string>;
  readonly directories: ReadonlyArray<string>;
  /** The last output that compiled. */
  readonly output: FileTree;
}

/**
 * The project's messages have errors, or it has no such module.
 *
 * @category errors
 * @since 0.3.0
 */
export class MessagesError extends Schema.TaggedError<
  MessagesError,
  { readonly brand: unique symbol }
>()("MessagesError", { details: Schema.String }) {
  override get message(): string {
    return `[${name}] ${this.details}`;
  }
}

export interface Project {
  /** Builds the project if it has changed since it was last built. */
  readonly refresh: Effect.Effect<Built>;
  /** The virtual module with a resolved ID, from the last output that compiled. */
  readonly module: (file: string) => Effect.Effect<string, MessagesError>;
}

const builtOf = Effect.fnUntraced(function* (session: Session.Session) {
  const state = yield* session.state;
  const { problem, warnings } = state;
  const { files, translations, catalogs } = yield* session.inputs;

  return {
    error: Option.map(problem, textOf),
    warning: Option.liftPredicate(warnings.trimEnd(), String.isNonEmpty),
    files,
    directories: [...Option.toArray(translations), ...catalogs],
    output: Option.getOrElse(state.files, (): FileTree => ({})),
  };
});

export const make = (options: Options, root: string): Effect.Effect<Project, never, Platform> =>
  Effect.map(sessionOf(options, root), (session) => ({
    refresh: Effect.andThen(session.refresh, builtOf(session)),
    module: (file) =>
      Effect.flatMap(session.state, ({ files, problem }) =>
        Effect.mapError(
          Effect.fromOption(Option.flatMap(files, Record.get(file))),
          () =>
            new MessagesError({
              details:
                Option.isNone(files) && Option.isSome(problem)
                  ? "the project's messages have not compiled yet"
                  : VirtualModules.missing(file, files),
            }),
        ),
      ),
  }));

const runtime = ManagedRuntime.make(Session.platform);

/** Runs what a bundler waits for. */
export const run = <A, E>(effect: Effect.Effect<A, E, Platform>): Promise<A> =>
  runtime.runPromise(effect);
