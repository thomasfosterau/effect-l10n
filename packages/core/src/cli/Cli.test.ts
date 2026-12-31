import { memoryLayer } from "@thomasfosterau/effect-l10n-testing";
import { defineConfig } from "../Config";
import { debug, target as debugTarget } from "../compiler/Debug";
import { make } from "../compiler/Target";
import { ExchangeError, type Format, type Progress } from "../Exchange";
import * as Message from "../Message";
import { Pattern } from "../messageformat/DataModel";
import { JsonDiagnostic } from "../Report";
import { File, hashContext, hashSource } from "../Translation";
import { type Exports, ModuleLoader, ModuleLoadError } from "../ModuleLoader";
import { assert, describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as TerminalCapabilities from "effect/cli/TerminalCapabilities";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Sink from "effect/Sink";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import * as Terminal from "effect/Terminal";
import * as TestConsole from "effect/testing/TestConsole";
import { run } from "./Cli";
import { Texts } from "./Flat";
import { ConfigExists } from "./Init";
import * as Output from "./Output";

const catalog = `import * as Message from "../Message";

export const greeting = Message.make("Hello, {$name}!");

export const broken = Message.make("Hello, {$name");
`;

/** A project in `/app`, its modules served by a stub loader. */
const project = (
  config: Parameters<typeof defineConfig>[0] = {
    sourceLocale: "en",
    locales: ["en", "de"],
    catalogs: ["src/**/*.messages.ts"],
    targets: [debug({})],
  },
  messages: Exports = {
    greeting: Message.make("Hello, {$name}!"),
    broken: Message.make("Hello, {$name"),
  },
) => {
  const modules: Record.ReadonlyRecord<string, Exports> = {
    "/app/effect-l10n.config.ts": { default: defineConfig(config) },
    "/app/src/app.messages.ts": messages,
  };
  return {
    files: {
      "/app/effect-l10n.config.ts": "",
      "/app/src/app.messages.ts": catalog,
      "/app/translations/de.json":
        '{ "locale": "de", "messages": { "greeting": "Hallo, {$name}!" } }\n',
    },
    modules,
  };
};

/** A project without translations yet, in four locales, with other files. */
const toMigrate = (extra: Record.ReadonlyRecord<string, string>, messages: Exports = {}) => {
  const { files, modules } = project(
    {
      sourceLocale: "en",
      locales: ["en", "de", "de-AT", "fr"],
      catalogs: ["src/**/*.messages.ts"],
      targets: [debug({})],
      variants: { "de-AT": "de" },
    },
    messages,
  );
  return {
    modules,
    files: { ...Record.remove(files, "/app/translations/de.json"), ...extra },
  };
};

const valid = project(undefined, { greeting: Message.make("Hello, {$name}!") });

/** An unreviewed machine draft, as a translation file's entry. */
const draft = (text: string) =>
  `{ "source": "${text}", "state": "new", "sourceHash": "0", "origin": { "agent": { "provider": "p", "model": "m" }, "at": "2026-01-01T00:00:00.000Z" } }`;

const loader = (modules: Record.ReadonlyRecord<string, Exports>) =>
  ModuleLoader.of({
    load: (file) =>
      Effect.fromOption(Record.get(modules, file)).pipe(
        Effect.mapError(() => new ModuleLoadError({ file, details: "Cannot find module" })),
      ),
  });

const terminal = Layer.succeed(
  Terminal.Terminal,
  Terminal.make({
    columns: Effect.succeed(100),
    rows: Effect.succeed(40),
    size: Effect.die("unused"),
    readInput: Effect.die("unused"),
    readLine: Effect.die("unused"),
    display: () => Effect.void,
  }),
);

/** Everything the CLI needs but its arguments and modules, fresh for each test. */
const services = Layer.mergeAll(
  memoryLayer(),
  Path.layer,
  terminal,
  Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make(() => Effect.die("unused")),
  ),
  Layer.succeed(TerminalCapabilities.TerminalCapabilities, {
    canColor: false,
    canAnimate: false,
    canPrompt: false,
  }),
  Output.layer,
  TestConsole.layer,
);

/** The tag of the error an exit failed with, if any. */
const failure = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit)
    ? Option.flatMap(Cause.findErrorOption(exit.cause), (error) =>
        Predicate.hasProperty(error, "_tag") && Predicate.isString(error._tag)
          ? Option.some(error._tag)
          : Option.none(),
      )
    : Option.none();

/** An Android library module's build file. */
const androidLibrary = (namespace: string) =>
  `plugins { id 'com.android.library' }\nandroid {\n  namespace '${namespace}'\n}\n`;

const FileJson = Schema.fromJsonString(File);
const encodeFile = Schema.encodeSync(FileJson);
const decodeFile = Schema.decodeEffect(FileJson);
const TextsJson = Schema.fromJsonString(Texts);
const encodeTexts = Schema.encodeSync(TextsJson);
const decodeTexts = Schema.decodeEffect(TextsJson);

/** The messages of a file in `/app/translations`. */
const messagesIn = Effect.fnUntraced(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;

  return (yield* decodeFile(yield* fs.readFileString(`/app/translations/${file}`))).messages;
});

/** A project in English and German whose translations all need review. */
const reviewedApp = (messages: Exports) =>
  project(
    {
      sourceLocale: "en",
      locales: ["en", "de"],
      catalogs: ["src/**/*.messages.ts"],
      targets: [debug({})],
      requiresReview: true,
    },
    messages,
  ).modules;

const StubCase = Schema.Struct({
  id: Schema.String,
  source: Pattern,
  target: Schema.OptionFromNullOr(Pattern),
  state: Schema.OptionFromNullOr(Schema.Literals(["new", "translated", "reviewed", "final"])),
});
const StubUnit = Schema.Struct({
  id: Schema.String,
  source: Schema.String,
  structure: Schema.String,
  isStale: Schema.Boolean,
  notes: Schema.Array(Schema.Struct({ category: Schema.String, text: Schema.String })),
  cases: Schema.Array(StubCase),
});
type StubUnit = typeof StubUnit.Type;
const StubJson = Schema.fromJsonString(
  Schema.toCodecJson(
    Schema.Struct({
      sourceLocale: Schema.String,
      locale: Schema.String,
      units: Schema.Array(StubUnit),
    }),
  ),
);
const encodeStub = Schema.encodeSync(StubJson);
const decodeStub = Schema.decodeEffect(StubJson);

/** An exchange format that writes the document as JSON. */
const stubFormat: Format = {
  name: "stub",
  extensions: [".json5"],
  write: (document) => Effect.sync(() => encodeStub(document)),
  read: (text) =>
    decodeStub(text).pipe(
      Effect.mapBoth({
        onFailure: ({ message }) => new ExchangeError({ details: message }),
        onSuccess: (document) => ({ ...document, problems: [] }),
      }),
    ),
};

/** A current translation, as its file has it. */
const entry = (source: string, state: "new" | "translated" | "reviewed", from: string) => ({
  source,
  state,
  sourceHash: hashSource(from),
  contextHash: hashContext(),
});

/** A translator's text for one message, in a state if the tool has them. */
const translate =
  (id: string, text: string, state: Option.Option<Progress> = Option.none()) =>
  (unit: StubUnit): StubUnit =>
    unit.id === id
      ? {
          ...unit,
          cases: Array.map(unit.cases, (one) => ({
            ...one,
            target: Option.some([text]),
            state,
          })),
        }
      : unit;

const Findings = Schema.fromJsonString(Schema.Array(JsonDiagnostic));

/**
 * Writes `files`, then runs the CLI with `args` from `/app`, and gives its
 * exit, everything printed to stdout and stderr in the test so far, and the
 * file system.
 */
const cli = Effect.fn("cli")(function* (
  args: ReadonlyArray<string>,
  setup: {
    readonly files?: Record.ReadonlyRecord<string, string>;
    readonly modules?: Record.ReadonlyRecord<string, Exports>;
  } = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* Effect.forEach(
    Record.toEntries(setup.files ?? {}),
    ([file, text]) =>
      fs
        .makeDirectory(path.dirname(file), { recursive: true })
        .pipe(Effect.andThen(fs.writeFileString(file, text))),
    { concurrency: 1, discard: true },
  );
  const exit = yield* Effect.exit(
    run.pipe(
      Effect.provideService(
        Stdio.Stdio,
        Stdio.make({
          args: Effect.succeed(["--cwd", "/app", ...args]),
          stdout: () => Sink.drain,
          stderr: () => Sink.drain,
          stdin: Stream.empty,
        }),
      ),
      Effect.provideService(ModuleLoader, loader(setup.modules ?? {})),
    ),
  );
  const stdout = Array.join(Array.map(yield* TestConsole.logLines, String), "\n");
  const stderr = Array.join(Array.map(yield* TestConsole.errorLines, String), "\n");

  return { exit, stdout, stderr, fs };
});

describe("effect-l10n", () => {
  it.layer(services, { buildPerTest: true })((scoped) => {
    scoped.effect("documents every command in --help", (context) =>
      Effect.forEach(
        [
          [],
          ["init"],
          ["compile"],
          ["watch"],
          ["validate"],
          ["translate"],
          ["review"],
          ["status"],
          ["sync"],
          ["export"],
          ["import"],
          ["migrate"],
        ],
        (command) =>
          Effect.gen(function* () {
            const before = (yield* TestConsole.logLines).length;
            const { exit } = yield* cli([...command, "--help"]);
            assert.isTrue(Exit.isSuccess(exit));
            const help = Array.join(
              Array.map(Array.drop(yield* TestConsole.logLines, before), String),
              "\n",
            );
            context.expect(help).toMatchSnapshot(Array.join(["effect-l10n", ...command], " "));
          }),
        { concurrency: 1, discard: true },
      ),
    );

    describe("translate", () => {
      const config: Parameters<typeof defineConfig>[0] = {
        sourceLocale: "en",
        locales: ["en", "de"],
        catalogs: ["src/**/*.messages.ts"],
        targets: [debug({})],
      };
      const messages = {
        greeting: Message.make("Hello, {$name}!"),
        farewell: Message.make("Goodbye"),
      };
      const readFile = Schema.decodeUnknownEffect(Schema.fromJsonString(File));

      scoped.effect("writes a draft for each missing translation, with its model", () =>
        Effect.gen(function* () {
          const agent = { provider: "p", model: "m" };
          const { exit, stderr, fs } = yield* cli(
            ["translate"],
            project(
              {
                ...config,
                translator: { translate: () => Effect.succeed({ text: "Tschüss", agent }) },
              },
              messages,
            ),
          );
          assert.isTrue(Exit.isSuccess(exit));
          const file = yield* readFile(yield* fs.readFileString("/app/translations/de.json"));
          assert.strictEqual(file.messages["greeting"], "Hallo, {$name}!");
          assert.deepStrictEqual(file.messages["farewell"], {
            source: "Tschüss",
            state: "new",
            sourceHash: hashSource("Goodbye"),
            contextHash: hashContext(),
            origin: { agent, at: DateTime.makeUnsafe(0) },
          });
          assert.include(stderr, "Drafted 1 translation, 1 file written; 0 rejected or failed.");
        }),
      );

      scoped.effect("replaces a stale draft in its own file, and then has nothing to do", () =>
        Effect.gen(function* () {
          const agent = { provider: "p", model: "m" };
          const base = project(
            { ...config, translator: { translate: () => Effect.succeed({ text: "Neu", agent }) } },
            messages,
          );
          const nested = "/app/translations/app/de.json";
          const setup = {
            ...base,
            files: {
              ...base.files,
              [nested]:
                '{ "locale": "de", "messages": { "farewell": { "source": "Alt", "state": "new", "sourceHash": "0" } } }',
            },
          };
          const { exit, fs } = yield* cli(["translate"], setup);
          assert.isTrue(Exit.isSuccess(exit));
          const replaced = yield* readFile(yield* fs.readFileString(nested));
          assert.deepInclude(replaced.messages["farewell"], { source: "Neu" });
          const untouched = yield* fs.readFileString("/app/translations/de.json");
          assert.strictEqual(untouched, base.files["/app/translations/de.json"]);
          const again = yield* cli(["translate"], { modules: base.modules });
          assert.include(again.stderr, "Drafted 0 translations, 0 files written");
        }),
      );

      scoped.effect("keeps the drafts it has received when it is stopped", () =>
        Effect.gen(function* () {
          const agent = { provider: "p", model: "m" };
          const stuck = yield* Deferred.make<void>();
          const setup = project(
            {
              ...config,
              translator: {
                translate: (request) =>
                  request.messageId === "farewell"
                    ? Effect.succeed({ text: "Tschüss", agent })
                    : Effect.andThen(Deferred.succeed(stuck, undefined), Effect.never),
              },
            },
            { ...messages, thanks: Message.make("Thanks") },
          );
          const running = yield* Effect.forkChild(cli(["translate", "--concurrency", "1"], setup));
          yield* Deferred.await(stuck);
          yield* Fiber.interrupt(running);
          const fs = yield* FileSystem.FileSystem;
          const file = yield* readFile(yield* fs.readFileString("/app/translations/de.json"));
          assert.deepInclude(file.messages["farewell"], { source: "Tschüss" });
          assert.notProperty(file.messages, "thanks");
        }),
      );

      scoped.effect("fails with a config error when the config has no translator", () =>
        Effect.gen(function* () {
          const { exit } = yield* cli(["translate"], project(config, messages));
          assert.deepStrictEqual(failure(exit), Option.some("ConfigError"));
        }),
      );
    });

    describe("review", () => {
      const agent = { provider: "p", model: "m" };
      const base = project(
        {
          sourceLocale: "en",
          locales: ["en", "de"],
          catalogs: ["src/**/*.messages.ts"],
          targets: [debug({})],
          requiresReview: true,
        },
        { greeting: Message.make("Hello, {$name}!"), farewell: Message.make("Goodbye") },
      );
      const setup = (farewell = draft("Tschüss")) => ({
        ...base,
        files: {
          ...base.files,
          "/app/translations/de.json": `{ "locale": "de", "messages": { "greeting": "Hallo, {$name}!", "farewell": ${farewell} } }`,
        },
      });
      const readFile = Schema.decodeUnknownEffect(Schema.fromJsonString(File));

      scoped.effect("lets a project that requires review pass validate, once recorded", () =>
        Effect.gen(function* () {
          const before = yield* cli(["validate"], setup());
          assert.deepStrictEqual(failure(before.exit), Option.some("ProblemsFound"));
          assert.include(before.stdout, "error[unreviewed-translation]");
          const { exit, stderr, fs } = yield* cli(["review", "--by", "ana", "--locale", "de"], {
            modules: base.modules,
          });
          assert.isTrue(Exit.isSuccess(exit));
          assert.include(stderr, "Recorded ana's review of 2 translations, 1 file written");
          const file = yield* readFile(yield* fs.readFileString("/app/translations/de.json"));
          assert.deepStrictEqual(file.messages, {
            farewell: {
              source: "Tschüss",
              state: "reviewed",
              sourceHash: hashSource("Goodbye"),
              contextHash: hashContext(),
              origin: {
                agent,
                at: DateTime.makeUnsafe("2026-01-01T00:00:00.000Z"),
                review: { outcome: "reviewed", by: "ana", at: DateTime.makeUnsafe(0) },
              },
            },
            greeting: {
              source: "Hallo, {$name}!",
              state: "reviewed",
              sourceHash: hashSource("Hello, {$name}!"),
              contextHash: hashContext(),
            },
          });
          const after = yield* cli(["validate"], { modules: base.modules });
          assert.isTrue(Exit.isSuccess(after.exit));
          const again = yield* cli(["review", "--by", "bo", "--all"], { modules: base.modules });
          assert.include(again.stderr, "Recorded bo's review of 0 translations, 0 files written");
        }),
      );

      scoped.effect("reviews only the message it is given", () =>
        Effect.gen(function* () {
          const args = ["review", "--by", "ana", "--message", "farewell", "--file", "de.json"];
          const { fs } = yield* cli(args, setup());
          const file = yield* readFile(yield* fs.readFileString("/app/translations/de.json"));
          assert.strictEqual(file.messages["greeting"], "Hallo, {$name}!");
          assert.deepInclude(file.messages["farewell"], { state: "reviewed" });
        }),
      );

      scoped.effect("doesn't review a translation with an error", () =>
        Effect.gen(function* () {
          const broken = setup(draft("Tschüss, {$who}"));
          const { exit, stdout, fs } = yield* cli(["review", "--by", "ana", "--all"], broken);
          assert.deepStrictEqual(failure(exit), Option.some("ProblemsFound"));
          assert.include(stdout, "error[unknown-variable]");
          const file = yield* readFile(yield* fs.readFileString("/app/translations/de.json"));
          assert.deepInclude(file.messages["farewell"], { state: "new" });
          assert.deepInclude(file.messages["greeting"], { state: "reviewed" });
        }),
      );

      scoped.effect("writes nothing unless it is told what was reviewed, and finds it", () =>
        Effect.gen(function* () {
          const given = setup();
          const vague = yield* cli(["review", "--by", "ana"], given);
          assert.deepStrictEqual(failure(vague.exit), Option.some("NothingToReview"));
          const args = ["review", "--by", "ana", "--message", "farewell", "--message", "fairwell"];
          const mistyped = yield* cli(args, given);
          assert.deepStrictEqual(failure(mistyped.exit), Option.some("NothingToReview"));
          assert.include(mistyped.stderr, "--message fairwell");
          assert.strictEqual(
            yield* mistyped.fs.readFileString("/app/translations/de.json"),
            given.files["/app/translations/de.json"],
          );
        }),
      );
    });

    describe("status", () => {
      const partly = project(undefined, {
        greeting: Message.make("Hello, {$name}!"),
        farewell: Message.make("Goodbye"),
        title: Message.make("Welcome"),
      });

      scoped.effect("prints each locale's coverage, and fails below a threshold", () =>
        Effect.gen(function* () {
          const { exit, stdout } = yield* cli(["status"], partly);
          assert.isTrue(Exit.isSuccess(exit));
          assert.include(stdout, "de           33%           1    0      0        2");
          const passing = yield* cli(["status", "--threshold", "33"], partly);
          assert.isTrue(Exit.isSuccess(passing.exit));
          const failing = yield* cli(["status", "--threshold", "34"], partly);
          assert.deepStrictEqual(failure(failing.exit), Option.some("BelowThreshold"));
          assert.include(failing.stderr, "Below 34% coverage: de.");
        }),
      );

      scoped.effect("prints JSON, and rejects a locale the project doesn't serve", () =>
        Effect.gen(function* () {
          const { stdout } = yield* cli(["--format", "json", "status"], partly);
          assert.deepStrictEqual(
            yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Json))(stdout),
            [{ locale: "de", percent: 33, total: 3, translated: 1, new: 0, stale: 0, missing: 2 }],
          );
          const unknown = yield* cli(["status", "--locale", "fr"], partly);
          assert.deepStrictEqual(failure(unknown.exit), Option.some("ConfigError"));
        }),
      );
    });

    describe("watch", () => {
      scoped.effect("fails visibly when the file watcher cannot start", () =>
        Effect.gen(function* () {
          const { exit, stderr } = yield* cli(["watch"], valid);
          assert.deepStrictEqual(failure(exit), Option.some("CompileError"));
          assert.include(stderr, "error: /app:");
          assert.include(stderr, "watch");
          assert.notInclude(stderr, "Watching for changes");
        }),
      );
    });

    describe("compile", () => {
      scoped.effect("writes each target's files and summarises the build", () =>
        Effect.gen(function* () {
          const { exit, stderr, fs } = yield* cli(["compile"], valid);
          assert.isTrue(Exit.isSuccess(exit));
          assert.include(
            yield* fs.readFileString("/app/generated/l10n/debug/ir.json"),
            '"greeting"',
          );
          assert.deepStrictEqual(stderr.split("\n"), [
            "debug → generated/l10n/debug: 1 file written, 0 removed",
            "Compiled 1 message in 2 locales for debug: no problems.",
          ]);
        }),
      );

      scoped.effect("prints code frames and fails when a finding is an error", () =>
        Effect.gen(function* () {
          const { exit, stdout, stderr } = yield* cli(["compile"], project());
          assert.deepStrictEqual(failure(exit), Option.some("ProblemsFound"));
          assert.include(stdout, "error[syntax-error]");
          assert.include(stdout, "--> src/app.messages.ts:5:");
          assert.include(stderr, "error: Compiled 2 messages in 2 locales for debug: 1 error.");
        }),
      );

      scoped.effect("writes to --out-dir", () =>
        Effect.gen(function* () {
          const { fs } = yield* cli(["compile", "--out-dir", "out"], valid);
          assert.isTrue(yield* fs.exists("/app/out/debug/ir.json"));
        }),
      );

      scoped.effect("reports a --target the config doesn't have", () =>
        Effect.gen(function* () {
          const { exit, stderr } = yield* cli(["compile", "--target", "web"], valid);
          assert.deepStrictEqual(failure(exit), Option.some("ConfigError"));
          assert.include(
            stderr,
            "error: /app/effect-l10n.config.ts: there is no target named web; the config has debug",
          );
        }),
      );

      scoped.effect("reports a config that doesn't load", () =>
        Effect.gen(function* () {
          const { exit, stderr } = yield* cli(["compile", "--config", "other.config.ts"], valid);
          assert.deepStrictEqual(failure(exit), Option.some("ConfigError"));
          assert.include(stderr, "error: /app/other.config.ts");
        }),
      );
    });

    describe("validate, with usedIn", () => {
      const named = make({ ...debugTarget, name: "named", accessors: (id) => [`t_${id}`] });
      const silent = make({
        name: "silent",
        options: debugTarget.options,
        capabilities: debugTarget.capabilities,
        emit: debugTarget.emit,
      });
      const setup = (
        config: Partial<Parameters<typeof defineConfig>[0]> = {},
        files: Record.ReadonlyRecord<string, string> = {},
      ) => {
        const base = project(
          {
            sourceLocale: "en",
            locales: ["en"],
            catalogs: ["src/**/*.messages.ts"],
            targets: [named({}), debug({})],
            usedIn: ["**/*.ts"],
            ...config,
          },
          { greeting: Message.make("Hello"), farewell: Message.make("Goodbye") },
        );
        return {
          modules: base.modules,
          files: {
            "/app/effect-l10n.config.ts": "",
            "/app/src/app.messages.ts": "t_farewell",
            "/app/src/main.ts": "t_greeting();",
            ...files,
          },
        };
      };
      const unused = Effect.fnUntraced(function* (
        args: ReadonlyArray<string>,
        app: ReturnType<typeof setup>,
      ) {
        const { exit, stdout } = yield* cli([...args, "--format", "json"], app);

        assert.isTrue(Exit.isSuccess(exit));
        return Array.map(yield* Schema.decodeEffect(Findings)(stdout), (data) => [
          data.severity,
          data.code,
          data.file,
          data.messageId,
        ]);
      });

      scoped.effect("reports a message named only in catalogs, output and declarations", () =>
        Effect.gen(function* () {
          const elsewhere = {
            "/app/generated/l10n/named/messages.ts": "t_farewell",
            "/app/node_modules/dep/index.ts": "t_farewell",
            "/app/src/l10n.d.ts": "t_farewell",
          };
          assert.deepStrictEqual(yield* unused(["validate"], setup({}, elsewhere)), [
            ["warning", "unused-message", "src/app.messages.ts", "farewell"],
          ]);
        }),
      );

      scoped.effect("accepts a message once any file names it", () =>
        Effect.gen(function* () {
          const used = setup({}, { "/app/src/pages/bye.ts": "t_farewell()" });
          assert.deepStrictEqual(yield* unused(["validate"], used), []);
        }),
      );

      scoped.effect("doesn't look when another target could use it", () =>
        Effect.gen(function* () {
          assert.deepStrictEqual(yield* unused(["validate", "--target", "named"], setup()), []);
        }),
      );

      scoped.effect("doesn't look when a target can't say what code calls it", () =>
        Effect.gen(function* () {
          const app = setup({ targets: [named({}), silent({})] });
          assert.deepStrictEqual(yield* unused(["validate"], app), []);
        }),
      );

      scoped.effect("doesn't look when it is off", () =>
        Effect.gen(function* () {
          const off = setup({ severities: { "unused-message": "off" } });
          assert.deepStrictEqual(yield* unused(["validate"], off), []);
        }),
      );

      scoped.effect("leaves compile alone", () =>
        Effect.gen(function* () {
          assert.deepStrictEqual(yield* unused(["compile"], setup()), []);
        }),
      );

      scoped.effect("fails when usedIn matches nothing", () =>
        Effect.gen(function* () {
          const { exit } = yield* cli(["validate"], setup({ usedIn: ["app/**/*.ts"] }));
          assert.deepStrictEqual(failure(exit), Option.some("CompileError"));
        }),
      );
    });

    describe("validate", () => {
      scoped.effect("writes nothing", () =>
        Effect.gen(function* () {
          const { exit, stderr, fs } = yield* cli(["validate"], valid);
          assert.isTrue(Exit.isSuccess(exit));
          assert.isFalse(yield* fs.exists("/app/generated"));
          assert.strictEqual(stderr, "Checked 1 message in 2 locales for debug: no problems.");
        }),
      );

      scoped.effect("does not load TypeScript translations unless opted in", () =>
        Effect.gen(function* () {
          const { exit, stdout } = yield* cli(["validate", "--format", "json"], {
            ...valid,
            files: {
              ...valid.files,
              "/app/translations/ignored.ts": 'throw new Error("must not execute");\n',
              "/app/translations/ignored.d.ts": "export {};\n",
            },
          });
          assert.isTrue(Exit.isSuccess(exit));
          const findings = yield* Schema.decodeEffect(Findings)(stdout);
          assert.deepStrictEqual(
            Array.map(findings, (finding) => [finding.code, finding.severity, finding.file]),
            [["typescript-translations-disabled", "warning", "translations/ignored.ts"]],
          );
        }),
      );

      scoped.effect("prints findings as JSON, with nothing else on stdout", () =>
        Effect.gen(function* () {
          const { exit, stdout } = yield* cli(["validate", "--format", "json"], project());
          assert.deepStrictEqual(failure(exit), Option.some("ProblemsFound"));
          const findings = yield* Schema.decodeEffect(Findings)(stdout);
          assert.deepStrictEqual(
            Array.map(findings, (finding) => [finding.code, finding.line]),
            [["syntax-error", 5]],
          );
        }),
      );

      scoped.effect("prints GitHub Actions annotations", () =>
        Effect.gen(function* () {
          const { stdout } = yield* cli(["validate", "--format", "github"], project());
          assert.match(stdout, /^::error file=src\/app\.messages\.ts,line=5,/);
        }),
      );

      scoped.effect("prints an empty JSON array for a clean project", () =>
        Effect.gen(function* () {
          const { stdout } = yield* cli(["validate", "--format=json"], valid);
          assert.strictEqual(stdout, "[]");
        }),
      );
    });

    describe("init", () => {
      scoped.effect("configures the Apple target for a Swift package", () =>
        Effect.gen(function* () {
          const { exit, stderr, fs } = yield* cli(["init", "--locales", "en, de,fr"], {
            files: { "/app/Package.swift": "" },
          });
          assert.isTrue(Exit.isSuccess(exit));
          const config = yield* fs.readFileString("/app/effect-l10n.config.ts");
          assert.include(
            config,
            'import { apple } from "@thomasfosterau/effect-l10n-apple/AppleTarget";',
          );
          assert.include(config, 'locales: ["en", "de", "fr"],');
          assert.include(config, 'catalogs: ["l10n/**/*.messages.ts"],');
          assert.include(config, "targets: [apple({})],");
          assert.isTrue(yield* fs.exists("/app/l10n/app.messages.ts"));
          assert.deepStrictEqual(yield* fs.readDirectory("/app/translations"), [
            "de.json",
            "fr.json",
          ]);
          assert.include(stderr, "Found apple.");
        }),
      );

      scoped.effect(
        "configures the web target for a Vite app beside a Gradle build that isn't Android's",
        () =>
          Effect.gen(function* () {
            const { stderr, fs } = yield* cli(["init"], {
              files: {
                "/app/package.json": '{ "devDependencies": { "vite": "^8.0.0" } }',
                "/app/settings.gradle.kts": 'rootProject.name = "server"',
                "/app/build.gradle.kts": "plugins { java }",
              },
            });
            const config = yield* fs.readFileString("/app/effect-l10n.config.ts");
            assert.include(config, "targets: [web({})],");
            assert.include(config, 'locales: ["en"],');
            assert.isTrue(yield* fs.exists("/app/src/app.messages.ts"));
            assert.isFalse(yield* fs.exists("/app/translations"));
            assert.include(stderr, "Found vite.");
          }),
      );

      scoped.effect("configures the Android target with the app module's namespace", () =>
        Effect.gen(function* () {
          const { exit, stderr, fs } = yield* cli(["init"], {
            files: {
              "/app/build.gradle.kts":
                "plugins { alias(libs.plugins.android.application) apply false }",
              "/app/app/build.gradle.kts":
                'plugins { alias(libs.plugins.android.application) }\n\nandroid {\n    namespace = "com.example.basket"\n}\n',
              "/app/ui/build.gradle":
                "plugins { id 'com.android.library' }\n\nandroid {\n    namespace 'com.example.ui'\n}\n",
            },
          });
          assert.isTrue(Exit.isSuccess(exit), stderr);
          const config = yield* fs.readFileString("/app/effect-l10n.config.ts");
          assert.include(
            config,
            'import { android } from "@thomasfosterau/effect-l10n-android/AndroidTarget";',
          );
          assert.include(
            config,
            'targets: [android({ kotlin: { package: "com.example.basket.l10n", namespace: "com.example.basket" } })],',
          );
          assert.include(stderr, "Found android.");
        }),
      );

      scoped.effect("needs an Android namespace it can't read, or can't choose", () =>
        Effect.gen(function* () {
          const files = {
            "/app/one/build.gradle": androidLibrary("com.example.one"),
            "/app/two/build.gradle": androidLibrary("com.example.two"),
          };
          const unknown = yield* cli(["init", "--yes"], { files });
          assert.deepStrictEqual(failure(unknown.exit), Option.some("AndroidNamespaceUnknown"));
          assert.include(unknown.stderr, "pass it with --android-namespace");
          assert.isFalse(yield* unknown.fs.exists("/app/effect-l10n.config.ts"));

          const invalid = yield* cli(["init", "--android-namespace", "com.example-app"]);
          assert.isTrue(Exit.isFailure(invalid.exit));

          const given = yield* cli([
            "init",
            "-t",
            "android",
            "--android-namespace",
            "com.example.two",
          ]);
          assert.isTrue(Exit.isSuccess(given.exit), given.stderr);
          assert.include(
            yield* given.fs.readFileString("/app/effect-l10n.config.ts"),
            'namespace: "com.example.two"',
          );
        }),
      );

      scoped.effect("takes the targets it is given over what it detects", () =>
        Effect.gen(function* () {
          const { fs } = yield* cli(["init", "-t", "web", "-t", "apple"], {
            files: { "/app/Package.swift": "" },
          });
          const config = yield* fs.readFileString("/app/effect-l10n.config.ts");
          assert.include(config, "targets: [web({}), apple({})],");
        }),
      );

      scoped.effect("opts in to TypeScript translation modules explicitly", () =>
        Effect.gen(function* () {
          const { exit, fs } = yield* cli(["init", "--translation-modules"]);
          assert.isTrue(Exit.isSuccess(exit));
          assert.include(
            yield* fs.readFileString("/app/effect-l10n.config.ts"),
            'translations: { format: "json", dir: "translations", modules: true },',
          );
        }),
      );

      scoped.effect("keeps an existing config unless --force", () =>
        Effect.gen(function* () {
          const files = {
            "/app/effect-l10n.config.ts": "mine",
            "/app/src/app.messages.ts": "mine too",
          };
          const kept = yield* cli(["init"], { files });
          assert.isTrue(
            Exit.isFailure(kept.exit) &&
              Option.exists(Cause.findErrorOption(kept.exit.cause), Schema.is(ConfigExists)),
          );
          assert.include(
            kept.stderr,
            "error: effect-l10n.config.ts already exists; pass --force to overwrite it",
          );
          assert.strictEqual(yield* kept.fs.readFileString("/app/effect-l10n.config.ts"), "mine");

          const forced = yield* cli(["init", "--force"], { files });
          assert.isTrue(Exit.isSuccess(forced.exit));
          assert.include(
            yield* forced.fs.readFileString("/app/effect-l10n.config.ts"),
            "defineConfig",
          );
          assert.strictEqual(
            yield* forced.fs.readFileString("/app/src/app.messages.ts"),
            "mine too",
          );
        }),
      );
    });

    describe("export and import", () => {
      const base = project(
        {
          sourceLocale: "en",
          locales: ["en", "de", "de-AT", "fr"],
          catalogs: ["src/**/*.messages.ts"],
          targets: [debug({})],
          variants: { "de-AT": "de" },
        },
        {
          greeting: Message.make("Hello, {$name}!"),
          save: Message.make("Save", { context: "A button" }),
          size: Message.make("Size"),
          brand: Message.make("Acme", { doNotTranslate: true }),
        },
      );
      const german = {
        greeting: { source: "Hallo, {$name}!", state: "reviewed", sourceHash: "0" },
        save: "Speichern",
      } as const;
      const app = {
        modules: base.modules,
        files: {
          ...Record.remove(base.files, "/app/translations/de.json"),
          "/app/translations/app/de.json": encodeFile({ locale: "de", messages: german }),
          "/app/translations/de-AT.json": encodeFile({
            locale: "de-AT",
            messages: { greeting: "Servus, {$name}!" },
          }),
        },
      };
      const flat = "flat/{locale}.json";

      scoped.effect("writes each locale's own texts, and imports nothing if they come back", () =>
        Effect.gen(function* () {
          const { exit, stderr, fs } = yield* cli(["export", flat], app);
          assert.isTrue(Exit.isSuccess(exit), stderr);
          assert.include(stderr, "Exported 3 messages and 3 translations, 4 files written.");
          const written = yield* Effect.forEach(
            ["en", "de", "de-AT", "fr"],
            (locale) => Effect.flatMap(fs.readFileString(`/app/flat/${locale}.json`), decodeTexts),
            { concurrency: 1 },
          );
          assert.deepStrictEqual(written, [
            { greeting: "Hello, {$name}!", save: "Save", size: "Size" },
            { greeting: "Hallo, {$name}!", save: "Speichern" },
            { greeting: "Servus, {$name}!" },
            {},
          ]);
          const before = yield* fs.readFileString("/app/translations/app/de.json");
          const back = yield* cli(["import", flat], { modules: app.modules });
          assert.isTrue(Exit.isSuccess(back.exit), back.stderr);
          assert.include(
            back.stderr,
            "Imported 0 translations, 0 files written; 3 unchanged, 0 errors.",
          );
          assert.strictEqual(yield* fs.readFileString("/app/translations/app/de.json"), before);
        }),
      );

      scoped.effect("imports what changed, with the hash of the text it was made from", () =>
        Effect.gen(function* () {
          const { exit, stdout, stderr } = yield* cli(["import", flat], {
            modules: app.modules,
            files: {
              ...app.files,
              // The greeting has changed in the project since this was exported.
              "/app/flat/en.json": encodeTexts({
                greeting: "Hi, {$name}!",
                save: "Save",
                size: "Size",
              }),
              "/app/flat/de.json": encodeTexts({
                greeting: "Hi, {$name}!!",
                save: "{{Speichern}}",
                size: "Size",
                gone: "Weg",
              }),
              "/app/flat/de_AT.json": encodeTexts({ greeting: "Griaß di, {$name}!", save: "" }),
            },
          });
          assert.isTrue(Exit.isSuccess(exit), stderr);
          assert.include(stdout, "stale-translation");
          assert.include(stderr, "flat/de.json: gone: the project doesn't translate it");
          assert.include(stderr, "found no file for fr");
          assert.include(stderr, "Imported 3 translations, 3 files written; 2 unchanged");
          assert.deepStrictEqual(yield* messagesIn("app/de.json"), {
            greeting: {
              source: "Hi, {$name}!!",
              state: "translated",
              sourceHash: hashSource("Hi, {$name}!"),
              contextHash: hashContext(),
            },
            save: "Speichern",
          });
          // Still the source text, so nobody has translated it.
          assert.deepStrictEqual(yield* messagesIn("de.json"), {
            size: {
              source: "Size",
              state: "new",
              sourceHash: hashSource("Size"),
              contextHash: hashContext(),
            },
          });
          // A regional variant's text is made from its parent's, here the file's.
          assert.deepStrictEqual((yield* messagesIn("de-AT.json"))["greeting"], {
            source: "Griaß di, {$name}!",
            state: "translated",
            sourceHash: hashSource("Hi, {$name}!!"),
            contextHash: hashContext(),
          });
        }),
      );

      scoped.effect("leaves out a text with an error, and imports the rest", () =>
        Effect.gen(function* () {
          const given = {
            modules: app.modules,
            files: {
              ...app.files,
              "/app/flat/fr.json": encodeTexts({
                greeting: "Salut, {$nom}!",
                save: "{$",
                size: "Taille",
              }),
            },
          };
          const dry = yield* cli(["import", flat, "--dry-run"], given);
          assert.isFalse(yield* dry.fs.exists("/app/translations/fr.json"));
          const { exit, stdout, stderr } = yield* cli(
            ["import", flat, "--state", "reviewed"],
            given,
          );
          assert.deepStrictEqual(failure(exit), Option.some("ProblemsFound"));
          assert.include(stdout, "unknown-variable");
          assert.include(stderr, "Imported 1 translation, 1 file written; 0 unchanged, 2 errors.");
          assert.deepStrictEqual(yield* messagesIn("fr.json"), {
            size: {
              source: "Taille",
              state: "reviewed",
              sourceHash: hashSource("Size"),
              contextHash: hashContext(),
            },
          });
        }),
      );

      scoped.effect.each([
        [["export", "flat/de.json"], "needs {locale}"],
        [["export", "translations/{locale}.json"], "is in the project's translations directory"],
        [["import", flat], "found no locale's file"],
        [["import", "translations/{locale}.json"], "translations/de-AT.json: "],
      ] as const)("fails for %j", ([args, message]) =>
        Effect.gen(function* () {
          const { exit, stderr } = yield* cli(args, app);
          assert.deepStrictEqual(failure(exit), Option.some("ExchangeError"));
          assert.include(stderr, message);
        }),
      );
    });

    describe("export and import in an exchange format", () => {
      const files = "tool/{locale}.json5";
      const base = project(
        {
          sourceLocale: "en",
          locales: ["en", "de", "de-AT"],
          variants: { "de-AT": "de" },
          catalogs: ["src/**/*.messages.ts"],
          exchange: [stubFormat],
        },
        {
          brand: Message.make("Acme", { doNotTranslate: true }),
          bye: Message.make("Goodbye"),
          greeting: Message.make("Hello, {$name}!", { description: "On the home page" }),
          save: Message.make("Save"),
        },
      );
      const german = {
        bye: entry("Tschüss", "translated", "Bye"),
        greeting: entry("Hallo, {$name}!", "reviewed", "Hello, {$name}!"),
      };
      const app = {
        modules: base.modules,
        files: {
          ...base.files,
          "/app/translations/de.json": encodeFile({ locale: "de", messages: german }),
        },
      };

      /** Exports, changes de's units as a translator would, and imports them. */
      const roundTrip = Effect.fnUntraced(function* (
        change: (unit: StubUnit) => StubUnit,
        locale = "de",
      ) {
        const exported = yield* cli(["export", files], app);
        assert.isTrue(Exit.isSuccess(exported.exit), exported.stderr);
        const file = `/app/tool/${locale}.json5`;
        const document = yield* Effect.flatMap(exported.fs.readFileString(file), decodeStub);
        yield* exported.fs.writeFileString(
          file,
          encodeStub({ ...document, units: Array.map(document.units, change) }),
        );
        return yield* cli(["import", files], { modules: app.modules });
      });

      scoped.effect(
        "writes every message to translate, and imports nothing if they come back",
        () =>
          Effect.gen(function* () {
            const { exit, stderr, fs } = yield* cli(["export", files], app);
            assert.isTrue(Exit.isSuccess(exit), stderr);
            assert.include(stderr, "Exported 3 messages and 2 translations, 2 files written.");
            assert.isFalse(yield* fs.exists("/app/tool/en.json5"));
            const { units } = yield* Effect.flatMap(
              fs.readFileString("/app/tool/de.json5"),
              decodeStub,
            );
            assert.deepStrictEqual(
              Array.map(units, ({ id, isStale, cases }) => [
                id,
                isStale,
                Array.flatMap(cases, ({ state }) => Option.toArray(state)),
              ]),
              [
                ["bye", true, []],
                ["greeting", false, ["reviewed"]],
                ["save", false, []],
              ],
            );
            assert.deepStrictEqual(units[1]?.notes, [
              { category: "description", text: "On the home page" },
            ]);
            const back = yield* cli(["import", files], { modules: app.modules });
            assert.isTrue(Exit.isSuccess(back.exit), back.stderr);
            assert.include(back.stderr, "Imported 0 translations, 0 files written");
            assert.deepStrictEqual(yield* messagesIn("de.json"), german);
          }),
      );

      scoped.effect("takes a translation's state from its file, or from --state", () =>
        Effect.gen(function* () {
          const first = yield* roundTrip(translate("save", "Speichern", Option.some("final")));
          assert.isTrue(Exit.isSuccess(first.exit), first.stderr);
          assert.deepStrictEqual((yield* messagesIn("de.json"))["save"], {
            ...entry("Speichern", "translated", "Save"),
            state: "final",
          });
          yield* roundTrip(translate("save", "Sichern"));
          assert.deepStrictEqual(
            (yield* messagesIn("de.json"))["save"],
            entry("Sichern", "translated", "Save"),
          );
        }),
      );

      scoped.effect("moves the same text's state on, but never back", () =>
        Effect.gen(function* () {
          const text = "Tschüss";
          // A stale one that a translator says still fits is current again.
          yield* roundTrip(translate("bye", text, Option.some("reviewed")));
          assert.deepStrictEqual(yield* messagesIn("de.json"), {
            ...german,
            bye: entry(text, "reviewed", "Goodbye"),
          });
        }),
      );

      scoped.effect("leaves the same text alone when the tool gives it an earlier state", () =>
        Effect.gen(function* () {
          const { stderr } = yield* roundTrip((unit) => ({
            ...unit,
            cases: Array.map(unit.cases, (one) => ({
              ...one,
              state: Option.map(one.state, () => "translated" as const),
            })),
          }));
          assert.include(stderr, "Imported 0 translations");
          assert.deepStrictEqual(yield* messagesIn("de.json"), german);
        }),
      );

      scoped.effect("gives a variant no translation that is only what it shows anyway", () =>
        Effect.gen(function* () {
          const { stderr, fs } = yield* roundTrip(translate("bye", "Tschüss"), "de-AT");
          assert.include(stderr, "Imported 0 translations");
          assert.isFalse(yield* fs.exists("/app/translations/de-AT.json"));
          yield* roundTrip(translate("bye", "Baba"), "de-AT");
          assert.deepStrictEqual(yield* messagesIn("de-AT.json"), {
            bye: entry("Baba", "translated", "Tschüss"),
          });
        }),
      );

      scoped.effect("reports what it can't read, and imports the rest", () =>
        Effect.gen(function* () {
          const { exit, stderr } = yield* roundTrip((unit) =>
            unit.id === "bye"
              ? { ...translate("bye", "Servus")(unit), structure: "{$" }
              : translate("save", "Speichern")(unit),
          );
          assert.deepStrictEqual(failure(exit), Option.some("ProblemsFound"));
          assert.include(stderr, "tool/de.json5: bye: its structure has been changed");
          assert.include(stderr, "Imported 1 translation, 1 file written");
        }),
      );

      scoped.effect("refuses a file that is for another locale", () =>
        Effect.gen(function* () {
          const { fs } = yield* cli(["export", files], app);
          yield* fs.writeFileString(
            "/app/tool/de-AT.json5",
            yield* fs.readFileString("/app/tool/de.json5"),
          );
          const { exit, stderr } = yield* cli(["import", files], { modules: app.modules });
          assert.deepStrictEqual(failure(exit), Option.some("ExchangeError"));
          assert.include(stderr, "tool/de-AT.json5: it translates into de, not de-AT");
        }),
      );

      scoped.effect("refuses an extension that no format has", () =>
        Effect.gen(function* () {
          const { exit, stderr } = yield* cli(["export", "tool/{locale}.xlf"], app);
          assert.deepStrictEqual(failure(exit), Option.some("ExchangeError"));
          assert.include(stderr, "or a format in the config's `exchange`");
        }),
      );
    });

    describe("sync", () => {
      const hello = { greeting: Message.make("Hello") };
      const german = "/app/translations/de.json";
      const files = {
        ...valid.files,
        [german]: encodeFile({
          locale: "de",
          messages: { greeting: "Hallo", farewell: { source: "Tschüss", state: "final" } },
        }),
      };

      scoped.effect("records hashes, so that an edit to the source shows", () =>
        Effect.gen(function* () {
          const first = yield* cli(["sync"], { files, modules: reviewedApp(hello) });
          assert.isTrue(Exit.isSuccess(first.exit), first.stderr);
          assert.include(first.stderr, "de.json: farewell: its message is gone");
          assert.include(
            first.stderr,
            "Recorded hashes for 1 translation and deleted 0; 1 file written.",
          );
          assert.deepStrictEqual(yield* messagesIn("de.json"), {
            // It still records no state, since nobody has reviewed it.
            greeting: {
              source: "Hallo",
              sourceHash: hashSource("Hello"),
              contextHash: hashContext(),
            },
            farewell: { source: "Tschüss", state: "final" },
          });
          const edited = reviewedApp({ greeting: Message.make("Hi", { context: "In a letter" }) });
          const { stdout } = yield* cli(["validate"], { modules: edited });
          assert.include(stdout, "stale-translation");
          assert.include(stdout, "unreviewed-translation");
          // What it was made from stays recorded.
          const again = yield* cli(["sync"], { modules: edited });
          assert.include(again.stderr, "Recorded hashes for 0 translations");
        }),
      );

      scoped.effect("keeps a renamed message with an explicit ID, and prunes a deleted one", () =>
        Effect.gen(function* () {
          const renamed = reviewedApp({ hello: Message.make("Hello", { id: "greeting" }) });
          const { exit, stderr } = yield* cli(["sync", "--prune"], { files, modules: renamed });
          assert.isTrue(Exit.isSuccess(exit), stderr);
          assert.include(stderr, "and deleted 1; 1 file written.");
          assert.deepStrictEqual(Record.keys(yield* messagesIn("de.json")), ["greeting"]);
          // A message that comes back has no translation until someone gives it one.
          const readded = reviewedApp({ ...hello, farewell: Message.make("Bye") });
          const { stdout } = yield* cli(["status"], { modules: readded });
          assert.match(stdout, /de .*50%/);
        }),
      );

      scoped.effect("doesn't prune a project without messages", () =>
        Effect.gen(function* () {
          const { exit } = yield* cli(["sync", "--prune"], { files, modules: reviewedApp({}) });
          assert.deepStrictEqual(failure(exit), Option.some("NoMessages"));
          assert.strictEqual(Record.size(yield* messagesIn("de.json")), 2);
        }),
      );
    });

    describe("migrate", () => {
      const args = ["migrate", "--from", "i18next"];

      scoped.effect("writes a catalog and the translations of its messages", () =>
        Effect.gen(function* () {
          const { exit, stderr, fs } = yield* cli(
            [...args, "--context", "male", "locales/{locale}/{namespace}.json"],
            toMigrate({
              "/app/locales/en/translation.json": Array.join(
                [
                  '{ "nav": "Navigation", "nav.home": "Home `${x}`", "constructor": "C"',
                  '"item_one": "{{count}} `item`", "item_other": "{{count}} ${items}\\\\"',
                  '"friend": "Friend", "friend_male": "Boyfriend" }',
                ],
                ", ",
              ),
              "/app/locales/en/shop-front.json": '{ "pay": "Pay" }',
              "/app/locales/de/translation.json": '{ "nav": "Navi", "extra": "Extra" }',
              "/app/locales/de/shop-front.json": '{ "pay": "Zahlen" }',
              "/app/locales/de_AT/translation.json": '{ "nav": "Navi AT" }',
            }),
          );
          assert.isTrue(Exit.isSuccess(exit), stderr);
          expect(yield* fs.readFileString("/app/src/migrated.messages.ts")).toMatchInlineSnapshot(`
            "import * as Catalog from "@thomasfosterau/effect-l10n/Catalog";
            import * as Message from "@thomasfosterau/effect-l10n/Message";

            export default Catalog.make({
              shop_front: {
                pay: Message.make("Pay"),
              },
              nav_: Message.make("Navigation", { id: "nav" }),
              nav: {
                home: Message.make("Home \`$\\\\{x\\\\}\`"),
              },
              constructor: Message.make("C"),
              item: Message.make(\`.input {$count :number}
            .match $count
            one {{{$count} \\\`item\\\`}}
            * {{{$count} $\\\\{items\\\\}\\\\\\\\}}\`),
              friend: Message.make(\`.input {$context :string}
            .match $context
            male {{Boyfriend}}
            * {{Friend}}\`),
            });
            "
          `);
          const de = yield* fs
            .readFileString("/app/translations/de.json")
            .pipe(Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(File))));
          assert.deepStrictEqual(de.messages, {
            nav: { source: "Navi", state: "translated", sourceHash: hashSource("Navigation") },
            "shop_front.pay": {
              source: "Zahlen",
              state: "translated",
              sourceHash: hashSource("Pay"),
            },
          });
          // A variant's hash is of its parent's text, which only a loaded project knows.
          const at = yield* fs
            .readFileString("/app/translations/de-AT.json")
            .pipe(Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(File))));
          assert.deepStrictEqual(at.messages, { nav: { source: "Navi AT", state: "translated" } });
          assert.include(stderr, "found no file for fr");
          assert.include(stderr, "extra: the source locale lacks it");
          assert.include(stderr, "Imported 6 messages and 3 translations; 0 not imported.");
        }),
      );

      scoped.effect("imports the rest and fails when a message can't be converted", () =>
        Effect.gen(function* () {
          const { exit, stderr, fs } = yield* cli(
            ["migrate", "--from", "formatjs", "lang/{locale}.json"],
            toMigrate(
              { "/app/lang/en.json": '{ "bad": "{n", "greeting": "Hi", "0": "{0}" }' },
              { greeting: Message.make("Hello") },
            ),
          );
          assert.deepStrictEqual(failure(exit), Option.some("ProblemsFound"));
          assert.include(stderr, "error: lang/en.json: bad: Expected");
          assert.include(
            stderr,
            "greeting: the message ID `greeting` is already in src/app.messages.ts",
          );
          assert.include(stderr, "warning: lang/en.json: 0: `0` is now `_0`");
          assert.include(
            yield* fs.readFileString("/app/src/migrated.messages.ts"),
            'm_0: Message.make("{$_0}"),',
          );
        }),
      );

      scoped.effect("keeps what the project has, unless --force", () =>
        Effect.gen(function* () {
          const setup = toMigrate({
            "/app/m/en.json": '{ "a": "A", "b": "B" }',
            "/app/m/de.json": '{ "a": "neu", "b": "B" }',
            "/app/translations/de.json": '{ "locale": "de", "messages": { "a": "alt" } }',
          });
          const paraglide = ["migrate", "--from", "paraglide", "m/{locale}.json"];
          const dry = yield* cli([...paraglide, "--dry-run"], setup);
          assert.isTrue(Exit.isSuccess(dry.exit));
          assert.isFalse(yield* dry.fs.exists("/app/src/migrated.messages.ts"));

          const first = yield* cli(paraglide, setup);
          assert.include(first.stderr, "a: the project's translation is kept");
          const german = first.fs.readFileString("/app/translations/de.json");
          assert.include(yield* german, "alt");

          const forced = yield* cli([...paraglide, "--force"], {
            ...setup,
            modules: {
              ...setup.modules,
              "/app/src/migrated.messages.ts": { a: Message.make("Old") },
            },
          });
          assert.isTrue(Exit.isSuccess(forced.exit), forced.stderr);
          assert.include(yield* german, "neu");
        }),
      );

      scoped.effect.each([
        [["m/en.json"], "needs {locale}"],
        [["m/{locale}.json"], "found no file for en"],
        [["l/{locale}.json"], "l/en.json: "],
        [["l/{locale}.json", "--catalog", "src/app.messages.ts"], "already exists"],
      ] as const)("fails for %j", ([given, message]) =>
        Effect.gen(function* () {
          const { exit, stderr } = yield* cli(
            [...args, ...given],
            toMigrate({ "/app/l/en.json": "[]" }),
          );
          assert.deepStrictEqual(failure(exit), Option.some("MigrateError"));
          assert.include(stderr, message);
        }),
      );
    });

    scoped.effect("prints a usage error with the command's help", () =>
      Effect.gen(function* () {
        const { exit, stdout, stderr } = yield* cli(["compile", "--format", "xml"]);
        assert.deepStrictEqual(failure(exit), Option.some("ShowHelp"));
        assert.include(`${stdout}\n${stderr}`, "xml");
      }),
    );
  });
});
