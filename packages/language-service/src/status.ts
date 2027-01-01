/**
 * Loads the project in the working directory and writes its locales,
 * its functions and the status of its translations to standard output. The language server runs it as a process
 * of its own, because a module once loaded can't be loaded afresh.
 *
 * @since 0.3.0
 */
import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import * as NodeRuntime from "@effect/platform-node-shared/NodeRuntime";
import * as NodeStdio from "@effect/platform-node-shared/NodeStdio";
import { ProjectConfig } from "@thomasfosterau/effect-l10n/Config";
import * as Coverage from "@thomasfosterau/effect-l10n/Coverage";
import { ModuleLoader } from "@thomasfosterau/effect-l10n/ModuleLoader";
import * as Project from "@thomasfosterau/effect-l10n/Project";
import * as Array from "effect/Array";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Runtime from "effect/Runtime";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import { configFile, Report } from "./internal/report";

const program = Effect.fn("status")(function* () {
  const path = yield* Path.Path;
  const stdio = yield* Stdio.Stdio;
  const root = path.resolve(".");
  const config = yield* ProjectConfig.load(path.join(root, configFile));
  const project = yield* Project.load(root).pipe(Effect.provideService(ProjectConfig, config));
  // The config's locales leave out its pseudo-locales, which nobody translates.
  const statuses = Array.groupBy(
    Coverage.statuses(project, config.locales),
    ({ messageId }) => messageId,
  );
  const entries = Array.filterMap(project.messages, ({ id, file, message }) =>
    Option.match(Option.all([Option.fromUndefinedOr(file), Record.get(statuses, id)]), {
      onNone: () => Result.failVoid,
      onSome: ([from, found]) =>
        Result.succeed({
          file: from,
          text: message.source,
          statuses: Array.map(found, ({ locale, status }) => ({ locale, status })),
        }),
    }),
  );
  const line = yield* Schema.encodeEffect(Report)({
    sourceLocale: config.sourceLocale,
    locales: config.locales,
    functions: Array.map(config.functions, ({ name }) => name),
    messages: entries,
  });

  yield* Stream.run(Stream.make(`\n${line}\n`), stdio.stdout({ endOnDone: false }));
});

const platform = Layer.mergeAll(
  ModuleLoader.layer.pipe(Layer.provideMerge(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer))),
  NodeStdio.layer,
  Logger.layer([Logger.withConsoleError(Logger.formatSimple)]),
);

program().pipe(
  // The server passes this on, without where in the code it was thrown.
  Effect.tapError((error) => Console.error(error.message)),
  // oxlint-disable-next-line effecttsgo/strict-effect-provide -- this is the entry point
  Effect.provide(platform),
  NodeRuntime.runMain({
    disableErrorReporting: true,
    // The project's code may have left something open, which would keep the process alive.
    teardown: (exit) => Runtime.defaultTeardown(exit, (code) => process.exit(code)),
  }),
);
