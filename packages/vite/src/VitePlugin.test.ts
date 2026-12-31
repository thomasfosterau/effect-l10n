// Runs the plugin in real Vite builds and dev servers over scratch projects,
// which sit under `.e2e/`, inside this package, so that their configs resolve
// the workspace's packages. What a browser does with the updates is tested in
// `examples/vite`.
import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { assert, describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as MutableRef from "effect/MutableRef";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import ts from "typescript";
import { build, createLogger, createServer, type HotPayload } from "vite";
import { effectL10n, type Options } from "./VitePlugin";

const scratch = new URL("../.e2e/", import.meta.url).pathname;
const platform = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);

const config = (options = "") => `
import { defineConfig } from "@thomasfosterau/effect-l10n/Config";
import { web } from "@thomasfosterau/effect-l10n-web/WebTarget";

export default defineConfig({
  sourceLocale: "en",
  locales: ["en", "de"],
  catalogs: ["src/**/*.messages.ts"],
  targets: [web({ strategy: ["baseLocale"]${options} })],
});
`;

const catalog = `
import * as Message from "@thomasfosterau/effect-l10n/Message";
import { farewell } from "./copy";

export const greeting = Message.make("Hello, {$name}!");
export const bye = Message.make(farewell);
`;

const german = (greeting: string) =>
  `{ "locale": "de", "messages": { "greeting": "${greeting}", "bye": "Tschüss" } }`;

const main = `
import * as m from "virtual:effect-l10n/messages.js";

globalThis.document.title = m.greeting({ name: "Ana" }) + m.bye({});
import.meta.hot?.accept();
`;

const project: Record.ReadonlyRecord<string, string> = {
  "effect-l10n.config.ts": config(),
  "src/app.messages.ts": catalog,
  "src/copy.ts": `export const farewell = "Goodbye";\n`,
  "src/main.ts": main,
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
const scaffold = Effect.fnUntraced(function* (files: Record.ReadonlyRecord<string, string> = {}) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory(scratch, { recursive: true });
  const root = yield* fs.makeTempDirectoryScoped({ directory: scratch });
  yield* write(root, { ...project, ...files });

  return root;
});

/** A call to Vite's API rejected. */
class ViteFailed extends Schema.TaggedError<ViteFailed, { readonly brand: unique symbol }>()(
  "ViteFailed",
  { details: Schema.String },
) {}

const vite = <A>(call: () => Promise<A>) =>
  Effect.tryPromise({
    try: call,
    catch: (cause) => new ViteFailed({ details: globalThis.String(cause) }),
  });

const silent = createLogger("silent");

/** A dev server on the project, and what it sends to the browser. */
const serve = Effect.fnUntraced(function* (root: string, options: Options) {
  const server = yield* Effect.acquireRelease(
    vite(() =>
      createServer({
        root,
        configFile: false,
        customLogger: silent,
        appType: "custom",
        server: { middlewareMode: true, ws: false },
        optimizeDeps: { noDiscovery: true },
        plugins: [effectL10n(options)],
      }),
    ),
    (started) => Effect.ignore(vite(() => started.close())),
  );

  const sent = MutableRef.make<ReadonlyArray<HotPayload>>([]);
  const { client } = server.environments;
  client.hot.send = (payload: HotPayload | string) => {
    if (!String.isString(payload)) MutableRef.update(sent, Array.append(payload));
  };
  const code = (url: string) =>
    Effect.map(
      vite(() => client.transformRequest(url)),
      (result) => result?.code ?? "",
    );
  // As a browser would load them, so that the module graph is complete.
  const loadPage = Effect.gen(function* () {
    yield* code("/src/main.ts");
    yield* code("\0effect-l10n/messages.js");
    yield* code("\0effect-l10n/messages/greeting.js");
    yield* code("\0effect-l10n/messages/bye.js");
  });
  return {
    code,
    loadPage,
    sent: Effect.sync(() => MutableRef.get(sent)),
    forget: Effect.sync(() => MutableRef.set(sent, [])),
  };
});

const greetingUrl = "\0effect-l10n/messages/greeting.js";
const byeUrl = "\0effect-l10n/messages/bye.js";

/** Retries a check until the watcher has caught up. */
const eventually = <A, E, R>(check: Effect.Effect<A, E, R>) =>
  Effect.sandbox(check).pipe(Effect.retry({ schedule: Schedule.spaced("50 millis"), times: 200 }));

const typesOf = (payloads: ReadonlyArray<HotPayload>) =>
  Array.dedupe(Array.map(payloads, ({ type }) => type));

const bundle = (root: string, options: Options) =>
  vite(() =>
    build({
      root,
      configFile: false,
      customLogger: silent,
      build: {
        write: false,
        minify: false,
        rolldownOptions: { input: `${root}/src/main.ts` },
      },
      plugins: [effectL10n(options)],
    }),
  ).pipe(
    Effect.map((output) =>
      Array.join(
        Array.flatMap(Array.ensure(output), (each) =>
          "output" in each
            ? Array.map(each.output, (chunk) => (chunk.type === "chunk" ? chunk.code : ""))
            : [],
        ),
        "\n",
      ),
    ),
  );

/** The type errors in the project's `main.ts`, checked with its declarations. */
const typeErrors = (root: string): ReadonlyArray<string> => {
  const program = ts.createProgram([`${root}/src/main.ts`, `${root}/effect-l10n.d.ts`], {
    strict: true,
    noEmit: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ["lib.es2022.d.ts", "lib.dom.d.ts"],
    types: [],
  });
  return Array.map(ts.getPreEmitDiagnostics(program), ({ messageText }) =>
    ts.flattenDiagnosticMessageText(messageText, "\n"),
  );
};

describe("effectL10n", () => {
  it.layer(platform, { timeout: "60 seconds", excludeTestServices: true })((scoped) => {
    scoped.effect("bundles virtual modules, writing only their declarations", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = yield* scaffold();
        const code = yield* bundle(root, { output: "virtual" });
        assert.include(code, "Hallo, ");
        assert.include(code, "Tschüss");
        assert.isFalse(yield* fs.exists(`${root}/generated`));
        assert.isTrue(yield* fs.exists(`${root}/effect-l10n.d.ts`));
      }),
    );

    scoped.effect("types the virtual modules' messages", () =>
      Effect.gen(function* () {
        const root = yield* scaffold({
          "src/main.ts": `
import * as m from "virtual:effect-l10n/messages.js";
import { greeting } from "virtual:effect-l10n/messages/greeting.js";
import { getLocale, type Locale } from "virtual:effect-l10n/runtime.js";
import { middleware } from "virtual:effect-l10n/server.js";

const locale: Locale = getLocale();
export const text: string = m.greeting({ name: "Ana" }, { locale }) + greeting({ name: "Ana" });
export const handle = (request: Request) => middleware(request, () => new Response(text));
`,
        });
        yield* bundle(root, { output: "virtual" });
        assert.deepStrictEqual(typeErrors(root), []);
        yield* write(root, {
          "src/main.ts": `
import * as m from "virtual:effect-l10n/messages.js";
export const a = m.greeting({});
export const b = m.nothing({});
export const c = m.greeting({ name: "Ana" }, { locale: "fr" });
`,
        });
        assert.lengthOf(typeErrors(root), 3);
      }),
    );

    scoped.effect("writes to disk by default", () =>
      Effect.gen(function* () {
        const root = yield* scaffold({
          "src/main.ts": String.replace("virtual:effect-l10n/", "../generated/l10n/web/")(main),
        });
        const code = yield* bundle(root, {});
        assert.include(code, "Hallo, ");
      }),
    );

    scoped.effect("fails a build whose messages have errors, saying where", () =>
      Effect.gen(function* () {
        const root = yield* scaffold({ "translations/de.json": german("Hallo, {$who}!") });
        const { details } = yield* Effect.flip(bundle(root, { output: "virtual" }));
        assert.include(details, "translations/de.json:1:");
        assert.include(details, "$who");
      }),
    );

    scoped.effect("explains a target the config doesn't have", () =>
      Effect.gen(function* () {
        const root = yield* scaffold();
        const { details } = yield* Effect.flip(bundle(root, { target: "apple" }));
        assert.include(details, "there is no target named apple");
      }),
    );

    scoped.effect("explains that virtual modules can't be TypeScript", () =>
      Effect.gen(function* () {
        const root = yield* scaffold({ "effect-l10n.config.ts": config(`, output: "ts"`) });
        const { details } = yield* Effect.flip(bundle(root, { output: "virtual" }));
        assert.include(details, `need the web target's \`output: "js"\``);
      }),
    );

    scoped.effect("updates only the module of an edited message", () =>
      Effect.gen(function* () {
        const root = yield* scaffold();
        const dev = yield* serve(root, { output: "virtual" });
        yield* dev.loadPage;
        yield* write(root, { "translations/de.json": german("Servus, {$name}!") });
        yield* eventually(
          Effect.gen(function* () {
            assert.include(yield* dev.code(greetingUrl), "Servus, ");
            assert.deepStrictEqual(typesOf(yield* dev.sent), ["update"]);
          }),
        );
      }),
    );

    scoped.effect("follows what a catalog imports, new catalogs, and the config", () =>
      Effect.gen(function* () {
        const root = yield* scaffold();
        const dev = yield* serve(root, { output: "virtual" });
        yield* dev.loadPage;
        yield* write(root, { "src/copy.ts": `export const farewell = "So long";\n` });
        yield* eventually(
          Effect.map(dev.code(byeUrl), (code) => {
            assert.include(code, "So long");
          }),
        );
        yield* write(root, {
          "src/more.messages.ts": `
import * as Message from "@thomasfosterau/effect-l10n/Message";
export const extra = Message.make("Extra");
`,
        });
        yield* eventually(
          Effect.map(dev.code("\0effect-l10n/messages.js"), (code) => {
            assert.include(code, "extra");
          }),
        );
        yield* write(root, {
          "effect-l10n.config.ts": String.replace(`["en", "de"]`, `["en", "de", "fr"]`)(config()),
        });
        yield* eventually(
          Effect.map(dev.code("\0effect-l10n/runtime.js"), (code) => {
            assert.include(code, `"fr"`);
          }),
        );
      }),
    );

    scoped.effect("shows errors in the overlay, keeps the last output, and recovers", () =>
      Effect.gen(function* () {
        const root = yield* scaffold();
        const dev = yield* serve(root, { output: "virtual" });
        yield* dev.loadPage;
        yield* write(root, { "src/app.messages.ts": "export const greeting = ;\n" });
        yield* eventually(
          Effect.gen(function* () {
            const error = Array.findFirst(yield* dev.sent, (payload) => payload.type === "error");
            assert.isTrue(
              Option.exists(error, ({ err }) => err.message.includes("app.messages.ts")),
            );
          }),
        );
        assert.include(yield* dev.code(greetingUrl), "Hallo, ");
        yield* dev.forget;
        yield* write(root, {
          "src/app.messages.ts": String.replace("Hello", "Welcome")(catalog),
        });
        yield* eventually(
          Effect.gen(function* () {
            assert.include(yield* dev.code(greetingUrl), "Welcome, ");
            assert.include(typesOf(yield* dev.sent), "update");
          }),
        );
      }),
    );

    scoped.effect("starts with a project that doesn't load, and reloads once it does", () =>
      Effect.gen(function* () {
        const root = yield* scaffold({ "effect-l10n.config.ts": "export default {};\n" });
        const dev = yield* serve(root, { output: "virtual" });
        yield* write(root, { "effect-l10n.config.ts": config() });
        yield* eventually(
          Effect.gen(function* () {
            assert.include(typesOf(yield* dev.sent), "full-reload");
            assert.include(yield* dev.code(greetingUrl), "Hallo, ");
          }),
        );
      }),
    );
  });
});
