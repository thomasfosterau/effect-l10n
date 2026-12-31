/**
 * The Vite plugin: compiles the project's messages when a build or the dev
 * server starts, and again as its catalogs, translations and config are
 * edited, updating the page through hot module replacement. The app imports
 * the output from disk or as virtual modules.
 *
 * @since 0.3.0
 */
import * as Session from "@thomasfosterau/effect-l10n/bundler/Session";
import * as VirtualModules from "@thomasfosterau/effect-l10n/bundler/VirtualModules";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as MutableRef from "effect/MutableRef";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as String from "effect/String";
import {
  type ErrorPayload,
  type Logger,
  normalizePath,
  type Plugin,
  type ViteDevServer,
} from "vite";
import { importModule } from "./internal/loader";

const name = "effect-l10n";

/**
 * How the plugin finds the project, and how the app imports its output.
 *
 * - `cwd`: the project's directory, relative to Vite's root, which it is by
 *   default.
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

const settingsOf = (options: Options, root: string): Session.Settings => {
  const { declarations = "effect-l10n.d.ts", output = "disk" } = options;
  return {
    root,
    cwd: options.cwd ?? ".",
    config: options.config ?? "effect-l10n.config.ts",
    target: options.target ?? "web",
    outDir: Option.fromUndefinedOr(options.outDir),
    virtual: output === "virtual",
    declarations: Option.filter(
      Option.liftPredicate(declarations, Predicate.isString),
      () => output === "virtual",
    ),
  };
};

/** What the terminal prints and a failed build says. */
const textOf = ({ message, frame }: Session.Problem): string =>
  String.isEmpty(frame) ? message : frame.trimEnd();

/** What Vite's overlay shows. */
const payloadOf = ({ message, frame, at }: Session.Problem): ErrorPayload => ({
  type: "error",
  err: {
    message,
    stack: "",
    plugin: name,
    ...Record.getSomes({ frame: Option.liftPredicate(frame, String.isNonEmpty) }),
    ...Record.getSomes({ id: Option.map(at, ({ file }) => file) }),
    ...Record.getSomes({ loc: at }),
  },
});

const problemKey = Option.match({ onNone: () => "", onSome: textOf });

/** Logs what a build found that the last one hadn't. */
const log = (logger: Logger, before: Session.State, after: Session.State): void => {
  if (Option.isSome(after.problem) && problemKey(before.problem) !== problemKey(after.problem)) {
    logger.error(`[${name}] ${textOf(after.problem.value)}`, { timestamp: true });
  }
  if (after.warnings !== "" && before.warnings !== after.warnings) {
    logger.warn(`[${name}] ${after.warnings.trimEnd()}`, { timestamp: true });
  }
};

/**
 * An update clears Vite's overlay, whichever file it is for, so a problem
 * that is still there is shown again once the update has been sent.
 */
const overlayDelay = "100 millis";

/** What Vite must be told to watch: the rest is under its root. */
const watchedPaths = ({ files, translations }: Session.Inputs): ReadonlyArray<string> => [
  ...files,
  ...Option.toArray(translations),
];

interface Change {
  readonly before: Session.State;
  readonly outcome: Session.Outcome;
}

/** Builds again if a change to `file` can matter, and says what changed. */
const rebuild = (
  session: Session.Session,
  file: string,
  isNewOrGone: boolean,
): Effect.Effect<Option.Option<Change>> =>
  Effect.gen(function* () {
    if (!(yield* session.affects(file, isNewOrGone))) return Option.none();
    yield* session.invalidate(file);
    const before = yield* session.state;

    return Option.some({ before, outcome: yield* session.compile });
  });

/**
 * The plugin for the project `options` describe.
 *
 * ```ts
 * // vite.config.ts
 * import { effectL10n } from "@thomasfosterau/effect-l10n-vite/VitePlugin";
 * import { defineConfig } from "vite";
 *
 * export default defineConfig({ plugins: [effectL10n({ output: "virtual" })] });
 * ```
 *
 * A build with errors in its messages fails. The dev server keeps serving
 * the last output and shows the errors in Vite's overlay.
 *
 * @category constructors
 * @since 0.3.0
 */
export const effectL10n = (options: Options = {}): Plugin => {
  const isVirtual = options.output === "virtual";
  const runtime = ManagedRuntime.make(Session.platform);
  const current = MutableRef.make(Option.none<Session.Session>());
  const session = Effect.suspend(() =>
    Option.match(MutableRef.get(current), {
      onNone: () => Effect.die(`${name}: Vite hasn't resolved its config yet`),
      onSome: Effect.succeed,
    }),
  );
  const isServing = MutableRef.make(false);
  // Vite calls `hotUpdate` for each environment with the same `read`, and
  // one build answers them all.
  const changes = new WeakMap<object, Promise<Option.Option<Change>>>();

  const showProblem = (server: ViteDevServer) =>
    Effect.map(
      Effect.flatMap(session, (state) => state.state),
      ({ problem }) =>
        Option.map(problem, (found) => {
          server.environments.client.hot.send(payloadOf(found));
        }),
    );

  const watchInputs = (server: ViteDevServer) =>
    Effect.map(
      Effect.flatMap(session, (state) => state.inputs),
      (inputs) => {
        server.watcher.add([...watchedPaths(inputs)]);
      },
    );

  const changeOf = (server: ViteDevServer, file: string, isNewOrGone: boolean) =>
    Effect.gen(function* () {
      const change = yield* rebuild(yield* session, file, isNewOrGone);
      if (Option.isSome(change)) {
        const { before, outcome } = change.value;
        log(server.config.logger, before, outcome.state);
        yield* watchInputs(server);
        if (Option.isSome(before.problem) && Option.isNone(outcome.state.problem)) {
          server.environments.client.hot.send({ type: "update", updates: [] });
        }
      }

      return change;
    });

  return {
    name,
    // Before Vite's own resolver, which would look for the virtual modules'
    // relative imports on disk.
    enforce: "pre",

    configResolved(config) {
      MutableRef.set(isServing, config.command === "serve");
      MutableRef.set(
        current,
        Option.some(runtime.runSync(Session.make(settingsOf(options, config.root), importModule))),
      );
    },

    configureServer(server) {
      server.environments.client.hot.on("vite:client:connect", () =>
        runtime.runPromise(showProblem(server)),
      );
    },

    async buildStart() {
      const [before, { state }, inputs] = await runtime.runPromise(
        Effect.flatMap(session, (value) =>
          Effect.all([value.state, value.compile, value.inputs], { concurrency: 1 }),
        ),
      );
      Array.forEach(watchedPaths(inputs), (file) => {
        this.addWatchFile(file);
      });
      const fails = Option.isSome(state.problem) && !MutableRef.get(isServing);
      log(this.environment.logger, before, fails ? { ...state, problem: Option.none() } : state);
      if (fails) this.error(textOf(state.problem.value));
    },

    async watchChange(id) {
      if (MutableRef.get(isServing)) return;
      await runtime.runPromise(
        Effect.flatMap(session, (state) => state.invalidate(normalizePath(id))),
      );
    },

    resolveId(specifier, importer) {
      return isVirtual
        ? Option.getOrUndefined(VirtualModules.resolve(specifier, Option.fromUndefinedOr(importer)))
        : undefined;
    },

    async load(id) {
      const file = VirtualModules.fileOf(id);
      if (!isVirtual || Option.isNone(file)) return undefined;
      const state = await runtime.runPromise(Effect.flatMap(session, (value) => value.ready));
      return Option.match(Option.flatMap(state.files, Record.get(file.value)), {
        onNone: () =>
          this.error(
            Option.match(
              Option.filter(state.problem, () => Option.isNone(state.files)),
              {
                onNone: () => VirtualModules.missing(file.value, state.files),
                onSome: textOf,
              },
            ),
          ),
        onSome: (code) => ({
          code,
          moduleSideEffects: Option.match(state.files, {
            onNone: () => true,
            onSome: VirtualModules.hasSideEffects,
          }),
        }),
      });
    },

    async hotUpdate({ type, file, modules, read, server }) {
      const pending =
        changes.get(read) ?? runtime.runPromise(changeOf(server, file, type !== "update"));
      changes.set(read, pending);
      const change = await pending;
      if (this.environment.name === "client") {
        runtime.runFork(Effect.delay(showProblem(server), overlayDelay));
      }
      if (!isVirtual || Option.isNone(change)) return undefined;
      const { before, outcome } = change.value;
      if (Option.isNone(before.files) && Option.isSome(outcome.state.files)) {
        // The page has no working module to update.
        this.environment.moduleGraph.invalidateAll();
        this.environment.hot.send({ type: "full-reload" });
        return [];
      }
      const graph = this.environment.moduleGraph;
      return [
        ...modules,
        ...Array.getSomes(
          Array.map(outcome.changed, (changed) =>
            Option.fromUndefinedOr(graph.getModuleById(VirtualModules.idOf(changed))),
          ),
        ),
      ];
    },
  };
};
