/** Keeps what each open project's config and translations say up to date. */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as String from "effect/String";
import { Projects } from "./project";
import type { Entry, Report } from "./report";

/** A file, and the directory of the project it is in. */
export interface Member {
  readonly directory: string;
  /** The file's path from the directory, with forward slashes. */
  readonly file: string;
}

/** Long enough for an editor or a command to finish writing several files. */
const settling = "300 millis";

const sourcePattern = /\.(?:json|[cm]?[jt]s|[jt]sx)$/;

/**
 * A message's status in each locale, found by its file and text. Nothing when
 * messages with the same text differ, since the text doesn't say which it is.
 */
export const statusesOf = (
  report: Report,
  file: string,
  text: string,
): Option.Option<Entry["statuses"]> => {
  const found = Array.filterMap(report.messages, (entry) =>
    entry.file === file && entry.text === text ? Result.succeed(entry.statuses) : Result.failVoid,
  );
  const same = Array.every(found, (statuses) =>
    Array.every(statuses, ({ status }, index) =>
      Option.exists(
        Option.flatMap(Array.head(found), Array.get(index)),
        (first) => first.status === status,
      ),
    ),
  );
  return same ? Array.head(found) : Option.none();
};

/** Runs each project it is told of, again when its files change, and `refreshed` after each run. */
export const make = Effect.fnUntraced(function* (
  refreshed: (directory: string, report: Report) => Effect.Effect<void>,
) {
  const path = yield* Path.Path;
  const projects = yield* Projects;
  const reports = yield* Ref.make(HashMap.empty<string, Option.Option<Report>>());
  const runs = yield* FiberMap.make<string>();

  /** Starts over when a run is under way, which ends its process. */
  const run = (directory: string) =>
    projects.report(directory).pipe(
      Effect.tap((report) => Ref.update(reports, HashMap.set(directory, Option.some(report)))),
      Effect.flatMap((report) => refreshed(directory, report)),
      // What was last known is kept, for a file saved halfway through a change.
      Effect.catchTag("StatusError", (error) =>
        Effect.logWarning(`Could not run the project in ${directory}: ${error.details}`),
      ),
      Effect.delay(settling),
      FiberMap.run(runs, directory),
      Effect.asVoid,
    );

  const contains = (directory: string, file: string) => {
    const names = String.split(path.relative(directory, file), path.sep);
    return !Array.contains(names, "..") && !Array.contains(names, "node_modules");
  };

  return {
    /** The project a file is in, which is run if it hasn't been. */
    open: Effect.fnUntraced(function* (file: string, root: string) {
      const found = yield* projects.find(file, root);
      const known = yield* Ref.get(reports);
      yield* Effect.forEach(
        Option.toArray(Option.filter(found, (directory) => !HashMap.has(known, directory))),
        (directory) =>
          Effect.andThen(
            Ref.update(reports, HashMap.set(directory, Option.none())),
            run(directory),
          ),
        { concurrency: 1, discard: true },
      );

      return Option.map(found, (directory): Member => ({
        directory,
        file: String.replaceAll(path.sep, "/")(path.relative(directory, file)),
      }));
    }),
    /** Runs each project that one of the files may be part of. */
    changed: Effect.fnUntraced(function* (files: ReadonlyArray<string>) {
      const sources = Array.filter(files, (file) => sourcePattern.test(file));
      const affected = Array.filter(
        Array.fromIterable(HashMap.keys(yield* Ref.get(reports))),
        (directory) => Array.some(sources, (file) => contains(directory, file)),
      );
      yield* Effect.forEach(affected, run, { concurrency: 1, discard: true });
    }),
    /** What the last run that worked said about a project, once one has. */
    report: (directory: string) =>
      Effect.map(Ref.get(reports), (known) => Option.flatten(HashMap.get(known, directory))),
  };
});
