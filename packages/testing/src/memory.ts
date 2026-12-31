/**
 * An in-memory `FileSystem` for tests: files by absolute POSIX path, with
 * directories implied by the files under them.
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as PlatformError from "effect/PlatformError";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import * as String from "effect/String";

interface State {
  readonly files: Record.ReadonlyRecord<string, Uint8Array>;
  readonly directories: HashSet.HashSet<string>;
}

const notFound = (method: string, path: string) =>
  PlatformError.systemError({
    _tag: "NotFound",
    module: "FileSystem",
    method,
    description: "No such file or directory",
    pathOrDescriptor: path,
  });

/** `path` as an absolute path without a trailing slash. */
const normalise = (path: string) => {
  const trimmed = path.replace(/\/+$/, "");
  return String.startsWith("/")(trimmed) ? trimmed || "/" : `/${trimmed}`;
};

/** Every directory above `path`, the root first. */
const parentsOf = (path: string): ReadonlyArray<string> => {
  const segments = String.split(path, "/");
  return Array.map(Array.range(1, Math.max(1, segments.length - 1)), (count) =>
    Option.getOrElse(
      Option.liftPredicate(Array.join(Array.take(segments, count), "/"), String.isNonEmpty),
      () => "/",
    ),
  );
};

const under = (path: string) => (entry: string) =>
  entry !== path && String.startsWith(path === "/" ? "/" : `${path}/`)(entry);

const isDirectory = (state: State, path: string) =>
  HashSet.has(state.directories, path) || Array.some(Record.keys(state.files), under(path));

/** The names directly in the directory `path`, with their types, by name. */
const entriesOf = (state: State, path: string): ReadonlyArray<FileSystem.DirectoryEntry> => {
  const prefix = path === "/" ? "/" : `${path}/`;
  const found = Array.map(
    Array.filter([...Record.keys(state.files), ...state.directories], under(path)),
    (entry): FileSystem.DirectoryEntry => {
      const [name, ...rest] = String.split(entry.slice(prefix.length), "/");
      return {
        name,
        type: Array.isArrayEmpty(rest) && Record.has(state.files, entry) ? "File" : "Directory",
      };
    },
  );
  return Array.sort(
    Array.dedupeWith(found, (left, right) => left.name === right.name),
    Order.mapInput(Order.String, (entry: FileSystem.DirectoryEntry) => entry.name),
  );
};

const info = (type: FileSystem.File.Type, size: number): FileSystem.File.Info => ({
  type,
  mtime: Option.none(),
  atime: Option.none(),
  birthtime: Option.none(),
  dev: 0n,
  ino: Option.none(),
  mode: 0o644,
  nlink: Option.none(),
  uid: Option.none(),
  gid: Option.none(),
  rdev: Option.none(),
  size: ByteSize.bytes(size),
  blksize: Option.none(),
  blocks: Option.none(),
});

/**
 * A `FileSystem` holding `files` (absolute paths to their text), fresh each
 * time the layer is built. It reads, writes, lists, globs, stats and
 * removes; anything else fails as not found, and `watch` never emits.
 *
 * @since 0.1.0
 * @category layers
 */
export const memoryLayer = (
  files: Record.ReadonlyRecord<string, string> = {},
): Layer.Layer<FileSystem.FileSystem> =>
  Layer.effect(
    FileSystem.FileSystem,
    Effect.gen(function* () {
      const encoder = new TextEncoder();
      const state = yield* Ref.make<State>({
        files: Record.fromEntries(
          Array.map(Record.toEntries(files), ([path, text]) => [
            normalise(path),
            encoder.encode(text),
          ]),
        ),
        directories: HashSet.make("/"),
      });

      const withState =
        <A>(
          transform: (
            current: State,
            path: string,
          ) => Effect.Effect<A, PlatformError.PlatformError>,
        ) =>
        (raw: string) =>
          Effect.flatMap(Ref.get(state), (current) => transform(current, normalise(raw)));
      const stat = (method: string) =>
        withState((current, path) =>
          Option.match(Record.get(current.files, path), {
            onSome: (file) => Effect.succeed(info("File", file.length)),
            onNone: () =>
              isDirectory(current, path)
                ? Effect.succeed(info("Directory", 0))
                : Effect.fail(notFound(method, path)),
          }),
        );
      const addDirectories = (paths: ReadonlyArray<string>) =>
        Ref.update(state, (current) => ({
          ...current,
          directories: Array.reduce(paths, current.directories, (set, path) =>
            HashSet.add(set, path),
          ),
        }));
      return FileSystem.make({
        ...FileSystem.makeNoop({}),
        access: (path) => Effect.asVoid(stat("access")(path)),
        stat: stat("stat"),
        readFile: withState((current, path) =>
          Effect.fromOption(Record.get(current.files, path)).pipe(
            Effect.mapError(() => notFound("readFile", path)),
          ),
        ),
        writeFile: (raw, data) => {
          const path = normalise(raw);
          return addDirectories(parentsOf(path)).pipe(
            Effect.andThen(
              Ref.update(state, (current) => ({
                ...current,
                files: Record.set(current.files, path, data),
              })),
            ),
          );
        },
        makeDirectory: (raw) => {
          const path = normalise(raw);
          return addDirectories([...parentsOf(path), path]);
        },
        readDirectory: withState((current, path) =>
          isDirectory(current, path)
            ? Effect.succeed(Array.map(entriesOf(current, path), (entry) => entry.name))
            : Effect.fail(notFound("readDirectory", path)),
        ),
        readDirectoryEntries: withState((current, path) =>
          isDirectory(current, path)
            ? Effect.succeed(entriesOf(current, path))
            : Effect.fail(notFound("readDirectoryEntries", path)),
        ),
        remove: (raw, options) =>
          withState((current, path) =>
            Record.has(current.files, path) || isDirectory(current, path)
              ? Ref.set(state, {
                  files: Record.filter(
                    current.files,
                    (_, file) => file !== path && !under(path)(file),
                  ),
                  directories: HashSet.filter(
                    current.directories,
                    (dir) => dir !== path && !under(path)(dir),
                  ),
                })
              : options?.force === true
                ? Effect.void
                : Effect.fail(notFound("remove", path)),
          )(raw),
      });
    }),
  );
