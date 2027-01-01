/** Finds the project a file belongs to, and asks a process of its own about it. */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import { StatusError } from "./errors";
import { configFile, Report } from "./report";

const script = new URL("../status.js", import.meta.url);

// Editors run the server on their own build of Node, which may not run TypeScript.
const node = process.features.typescript ? process.execPath : "node";

const text = <E>(bytes: Stream.Stream<Uint8Array, E>) =>
  bytes.pipe(Stream.decodeText, Stream.mkString);

const decode = Schema.decodeEffect(Report);

const failed = (cause: { readonly message: string }) => new StatusError({ details: cause.message });

/** The project a file is in, and what its config says about its translations. */
export class Projects extends Context.Service<
  Projects,
  {
    /** The nearest directory above `file` with a config, going no higher than `root`. */
    readonly find: (file: string, root: string) => Effect.Effect<Option.Option<string>>;
    /** Runs the project's config and catalogs. */
    readonly report: (directory: string) => Effect.Effect<Report, StatusError>;
  }
>()("@thomasfosterau/effect-l10n-language-service/Projects") {
  static readonly layer = Layer.effect(
    Projects,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const program = yield* path.fromFileUrl(script);

      const isConfigured = (directory: string) =>
        fs.exists(path.join(directory, configFile)).pipe(Effect.orElseSucceed(() => false));

      const find = Effect.fnUntraced(function* (file: string, root: string) {
        const between = path.relative(root, path.dirname(file));
        const names = Array.filter(String.split(between, path.sep), String.isNonEmpty);
        if (path.isAbsolute(between) || Array.contains(names, "..")) return Option.none<string>();
        const directories = Array.scan(names, root, (parent, name) => path.join(parent, name));

        return yield* Effect.findFirst(Array.reverse(directories), isConfigured);
      });

      const report = Effect.fnUntraced(
        function* (directory: string) {
          const handle = yield* spawner.spawn(
            ChildProcess.make(node, [program], { cwd: directory, stdin: "ignore" }),
          );
          const [output, errors, code] = yield* Effect.all(
            [text(handle.stdout), text(handle.stderr), handle.exitCode],
            { concurrency: "unbounded" },
          );
          if (code !== 0) return yield* new StatusError({ details: String.trim(errors) });
          const line = Array.lastNonEmpty(String.split(String.trim(output), "\n"));

          return yield* decode(line);
        },
        Effect.scoped,
        Effect.timeout("1 minute"),
        Effect.catchTags({
          PlatformError: (error) => Effect.fail(failed(error)),
          SchemaError: (error) => Effect.fail(failed(error)),
          TimeoutError: (error) => Effect.fail(failed(error)),
        }),
      );

      return { find, report };
    }),
  );
}
