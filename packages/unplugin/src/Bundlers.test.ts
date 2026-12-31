// Runs the plugins in real builds and watch modes over scratch projects,
// which sit under `.e2e/`, inside this package, so that their configs resolve
// the workspace's packages. Next.js is tested in `examples/nextjs`.
import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { assert, describe, it } from "@effect/vitest";
import { rspack } from "@rspack/core";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as MutableRef from "effect/MutableRef";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as esbuild from "esbuild";
import webpack from "webpack";
import * as Esbuild from "./Esbuild";
import type { Options } from "./Esbuild";
import * as Rspack from "./Rspack";
import * as Webpack from "./Webpack";

const scratch = new URL("../.e2e/", import.meta.url).pathname;
const platform = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);

const config = `
import { defineConfig } from "@thomasfosterau/effect-l10n/Config";
import { web } from "@thomasfosterau/effect-l10n-web/WebTarget";

export default defineConfig({
  sourceLocale: "en",
  locales: ["en", "de"],
  catalogs: ["src/**/*.messages.ts"],
  targets: [web({ strategy: ["baseLocale"] })],
});
`;

const catalog = `
import * as Message from "@thomasfosterau/effect-l10n/Message";
import { farewell } from "./copy.ts";

export const greeting = Message.make("Hello, {$name}!");
export const bye = Message.make(farewell);
export const unused = Message.make("Nobody imports this");
`;

const german = (greeting: string) =>
  `{ "locale": "de", "messages": { "greeting": "${greeting}", "bye": "Tschüss", "unused": "Ungenutzt" } }`;

const main = `
import * as m from "virtual:effect-l10n/messages.js";

globalThis.shown = m.greeting({ name: "Ana" }) + m.bye({});
`;

const onDisk = String.replace("virtual:effect-l10n/", "../generated/l10n/web/")(main);

const project: Record.ReadonlyRecord<string, string> = {
  "effect-l10n.config.ts": config,
  "src/app.messages.ts": catalog,
  "src/copy.ts": `export const farewell: string = "Goodbye";\n`,
  "translations/de.json": german("Hallo, {$name}!"),
};

const write = Effect.fnUntraced(function* (
  root: string,
  files: Record.ReadonlyRecord<string, string>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* Effect.forEach(
    Record.toEntries(files),
    ([file, contents]) =>
      Effect.andThen(
        fs.makeDirectory(path.dirname(path.join(root, file)), { recursive: true }),
        fs.writeFileString(path.join(root, file), contents),
      ),
    { concurrency: 1, discard: true },
  );
});

/** A project of `files` over the default ones, removed after the test. */
const scaffold = Effect.fnUntraced(function* (
  options: Options,
  files: Record.ReadonlyRecord<string, string> = {},
) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory(scratch, { recursive: true });
  const root = yield* fs.makeTempDirectoryScoped({ directory: scratch });
  yield* write(root, {
    ...project,
    "src/main.js": options.output === "virtual" ? main : onDisk,
    ...files,
  });

  return root;
});

/** A bundler's API rejected. */
class BundlerFailed extends Schema.TaggedError<BundlerFailed, { readonly brand: unique symbol }>()(
  "BundlerFailed",
  { details: Schema.String },
) {}

type Report = (errors: ReadonlyArray<string>) => void;

interface Bundler {
  readonly name: string;
  /** Builds once, or again on each change if `watch`, until it is closed. */
  readonly start: (
    root: string,
    options: Options,
    watch: boolean,
    report: Report,
    /** Called once the plugin has built the project, before a module loads, but by esbuild. */
    onBuilt: () => Promise<void>,
  ) => Promise<() => Promise<void>>;
}

const onlyErrors = { all: false, errors: true } as const;

const messagesOf = (found: ReadonlyArray<{ readonly message: string }> = []) =>
  Array.map(found, ({ message }) => message);

/** Closes a webpack or Rspack compiler. */
const closing = (compiler: { readonly close: (callback: () => void) => void }) => () =>
  new Promise<void>((resolve) => {
    compiler.close(() => {
      resolve();
    });
  });

const beforeCompile = (run: () => Promise<void>) => ({
  apply: (compiler: {
    readonly hooks: {
      readonly beforeCompile: {
        readonly tapPromise: (name: string, run: () => Promise<void>) => void;
      };
    };
  }) => {
    compiler.hooks.beforeCompile.tapPromise("test", run);
  },
});

const watching = { aggregateTimeout: 20 };

const shared = (root: string) =>
  ({
    context: root,
    mode: "production",
    devtool: false,
    entry: "./src/main.js",
    output: { path: `${root}/dist`, filename: "main.js" },
    optimization: { minimize: false },
  }) as const;

const bundlers: ReadonlyArray<Bundler> = [
  {
    name: "webpack",
    start: async (root, options, watch, report, onBuilt) => {
      const compiler = webpack({
        ...shared(root),
        cache: { type: "filesystem", cacheDirectory: `${root}/cache` },
        plugins: [Webpack.effectL10n(options), beforeCompile(onBuilt)],
      });
      const done: Parameters<typeof compiler.run>[0] = (error, stats) => {
        report(error === null ? messagesOf(stats?.toJson(onlyErrors).errors) : [error.message]);
      };
      if (watch) compiler.watch(watching, done);
      else compiler.run(done);
      return closing(compiler);
    },
  },
  {
    name: "Rspack",
    start: async (root, options, watch, report, onBuilt) => {
      const compiler = rspack({
        ...shared(root),
        plugins: [Rspack.effectL10n(options), beforeCompile(onBuilt)],
      });
      const done: Parameters<typeof compiler.run>[0] = (error, stats) => {
        report(error === null ? messagesOf(stats?.toJson(onlyErrors).errors) : [error.message]);
      };
      if (watch) compiler.watch(watching, done);
      else compiler.run(done);
      return closing(compiler);
    },
  },
  {
    name: "esbuild",
    start: async (root, options, watch, report) => {
      const context = await esbuild.context({
        absWorkingDir: root,
        entryPoints: ["src/main.js"],
        bundle: true,
        charset: "utf8",
        outfile: "dist/main.js",
        logLevel: "silent",
        plugins: [
          Esbuild.effectL10n(options),
          {
            name: "report",
            setup: (build) => {
              build.onEnd(({ errors }) => {
                report(Array.map(errors, ({ text }) => text));
              });
            },
          },
        ],
      });
      // A rebuild rejects with the errors that `onEnd` reports.
      await (watch ? context.watch() : context.rebuild().catch(() => undefined));
      return () => context.dispose();
    },
  },
];

/** The bundler running over the project: its last bundle, and how it went. */
const run = Effect.fnUntraced(function* (
  bundler: Bundler,
  root: string,
  options: Options,
  watch: boolean,
  onBuilt: Effect.Effect<void> = Effect.void,
) {
  const fs = yield* FileSystem.FileSystem;
  const services = yield* Effect.context();
  const reports = MutableRef.make<ReadonlyArray<ReadonlyArray<string>>>([]);
  yield* Effect.acquireRelease(
    Effect.tryPromise({
      try: () =>
        bundler.start(
          root,
          options,
          watch,
          (errors) => {
            MutableRef.update(reports, Array.append(errors));
          },
          () => Effect.runPromiseWith(services)(onBuilt),
        ),
      catch: (cause) => new BundlerFailed({ details: globalThis.String(cause) }),
    }),
    (close) =>
      Effect.ignore(
        Effect.tryPromise({
          try: close,
          catch: (cause) => new BundlerFailed({ details: globalThis.String(cause) }),
        }),
      ),
  );
  const errors = Effect.sync(() =>
    Array.join(Array.flatten(Array.takeRight(MutableRef.get(reports), 1)), "\n"),
  );
  yield* eventually(
    Effect.sync(() => {
      assert.isNotEmpty(MutableRef.get(reports));
    }),
  );

  const builds = Effect.sync(() => MutableRef.get(reports).length);
  return { builds, errors, code: fs.readFileString(`${root}/dist/main.js`) };
});

/** Retries a check until the watcher has caught up. */
const eventually = <A, E, R>(check: Effect.Effect<A, E, R>) =>
  Effect.sandbox(check).pipe(Effect.retry({ schedule: Schedule.spaced("50 millis"), times: 200 }));

const outputs: ReadonlyArray<Options> = [{ output: "disk" }, { output: "virtual" }];

describe.each(bundlers)("$name", (bundler) => {
  describe.each(outputs)("with $output output", (options) => {
    it.layer(platform, { timeout: "60 seconds", excludeTestServices: true })((scoped) => {
      scoped.effect("bundles only the messages the app uses", () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const root = yield* scaffold(options);
          const { code, errors } = yield* run(bundler, root, options, false);
          assert.strictEqual(yield* errors, "");
          assert.include(yield* code, "Hallo, ");
          assert.include(yield* code, "Tschüss");
          assert.notInclude(yield* code, "Ungenutzt");
          const isVirtual = options.output === "virtual";
          assert.strictEqual(yield* fs.exists(`${root}/generated`), !isVirtual);
          assert.strictEqual(yield* fs.exists(`${root}/effect-l10n.d.ts`), isVirtual);
        }),
      );

      scoped.effect("fails a build whose messages have errors, saying where", () =>
        Effect.gen(function* () {
          const root = yield* scaffold(options, {
            "translations/de.json": german("Hallo, {$who}!"),
          });
          const { errors } = yield* run(bundler, root, options, false);
          assert.include(yield* errors, "translations/de.json:1:");
          assert.include(yield* errors, "$who");
        }),
      );

      scoped.effect("follows edits to translations, what a catalog imports and the config", () =>
        Effect.gen(function* () {
          const root = yield* scaffold(options);
          const { code } = yield* run(bundler, root, options, true);
          yield* write(root, { "translations/de.json": german("Servus, {$name}!") });
          yield* eventually(
            Effect.map(code, (text) => {
              assert.include(text, "Servus, ");
            }),
          );
          yield* write(root, { "src/copy.ts": `export const farewell: string = "So long";\n` });
          yield* eventually(
            Effect.map(code, (text) => {
              assert.include(text, "So long");
            }),
          );
          yield* write(root, {
            "effect-l10n.config.ts": String.replace(
              `["en", "de"]`,
              `["en", "de", "fr"]`,
            )(
              String.replace(
                "targets:",
                `severities: { "missing-translation": "off" }, targets:`,
              )(config),
            ),
          });
          yield* eventually(
            Effect.map(code, (text) => {
              assert.match(text, /["']fr["']/);
            }),
          );
        }),
      );

      // esbuild compares a plugin's files with how they were when a build ended,
      // so it would miss this.
      if (bundler.name !== "esbuild") {
        scoped.effect("notices an edit made during a build", () =>
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const root = yield* scaffold(options);
            const isArmed = MutableRef.make(false);
            const edit = Effect.suspend(() =>
              MutableRef.getAndSet(isArmed, false)
                ? Effect.ignore(
                    fs.writeFileString(`${root}/translations/de.json`, german("Servus, {$name}!")),
                  )
                : Effect.void,
            );
            const { code } = yield* run(bundler, root, options, true, edit);
            MutableRef.set(isArmed, true);
            yield* write(root, { "src/copy.ts": `export const farewell: string = "So long";\n` });
            yield* eventually(
              Effect.map(code, (text) => {
                assert.include(text, "So long");
                assert.include(text, "Servus, ");
              }),
            );
          }),
        );
      }

      scoped.effect("stops building once nothing changes", () =>
        Effect.gen(function* () {
          const root = yield* scaffold(options);
          const { builds } = yield* run(bundler, root, options, true);
          // What the first build wrote may be noticed, and build it again.
          yield* Effect.sleep("1500 millis");
          const before = yield* builds;
          yield* Effect.sleep("1 second");
          assert.strictEqual(yield* builds, before);
        }),
      );

      scoped.effect("notices a new catalog and a new translation file", () =>
        Effect.gen(function* () {
          const root = yield* scaffold(options, {
            "effect-l10n.config.ts": String.replace(
              "targets:",
              `severities: { "missing-translation": "warning" }, targets:`,
            )(config),
          });
          const { code } = yield* run(bundler, root, options, true);
          yield* write(root, {
            "src/more.messages.ts": `
import * as Message from "@thomasfosterau/effect-l10n/Message";
export const extra = Message.make("Extra");
`,
            "src/main.js": String.replace(
              "m.bye({})",
              "m.extra({})",
            )(options.output === "virtual" ? main : onDisk),
          });
          yield* eventually(
            Effect.map(code, (text) => {
              assert.include(text, "Extra");
            }),
          );
          yield* write(root, {
            "translations/more/de.json": `{ "locale": "de", "messages": { "extra": "Zugabe" } }`,
          });
          yield* eventually(
            Effect.map(code, (text) => {
              assert.include(text, "Zugabe");
            }),
          );
        }),
      );

      scoped.effect("reports errors while watching, and recovers", () =>
        Effect.gen(function* () {
          const root = yield* scaffold(options, {
            "src/copy.ts": "export const farewell = ;\n",
          });
          const { code, errors } = yield* run(bundler, root, options, true);
          assert.include(yield* errors, "app.messages.ts");
          yield* write(root, { "src/copy.ts": `export const farewell: string = "Goodbye";\n` });
          yield* eventually(
            Effect.gen(function* () {
              assert.strictEqual(yield* errors, "");
              assert.include(yield* code, "Goodbye");
            }),
          );
        }),
      );
    });
  });

  it.layer(platform, { timeout: "60 seconds", excludeTestServices: true })((scoped) => {
    scoped.effect("builds again from what is there when nothing was watching", () =>
      Effect.gen(function* () {
        const options: Options = { output: "virtual" };
        const root = yield* scaffold(options);
        yield* Effect.scoped(run(bundler, root, options, false));
        yield* write(root, { "translations/de.json": german("Moin, {$name}!") });
        const { code } = yield* run(bundler, root, options, false);
        assert.include(yield* code, "Moin, ");
      }),
    );
  });
});
