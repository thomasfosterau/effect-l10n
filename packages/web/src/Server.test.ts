import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { afterEach, assert, describe, it, vi } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { type Compiled, emit, importFrom, writeTree } from "./__fixtures__/harness";
import type { Options } from "./WebTarget";

interface Server {
  readonly middleware: (
    request: Request,
    resolve: (args: {
      request: Request;
      locale: string;
      dir: "ltr" | "rtl";
    }) => Response | Promise<Response>,
    options?: { readonly redirect?: boolean },
  ) => Promise<Response>;
  readonly withLocale: <A>(locale: string, f: () => A) => A;
}

class RequestFailed extends Schema.TaggedError<RequestFailed, { readonly brand: unique symbol }>()(
  "RequestFailed",
  { cause: Schema.Unknown },
) {}

const sources = [
  { id: "hello", locales: { en: "Hello {$name}", de: "Hallo {$name}", ar: "مرحبا {$name}" } },
];

const app = Effect.fn("app")(function* (options: typeof Options.Encoded) {
  const path = yield* Path.Path;
  const dir = yield* writeTree(yield* emit(sources, options));
  const server = yield* importFrom<Server>(path.join(dir, "server.js"));
  const { hello } = yield* importFrom<{ hello: Compiled }>(path.join(dir, "messages.js"));

  return { server, hello };
});

const send = <A>(transform: () => Promise<A>) =>
  Effect.tryPromise({ try: transform, catch: (cause) => new RequestFailed({ cause }) });

const ok = () => new Response("ok");

describe("SSR middleware", () => {
  it.layer(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer))((scoped) => {
    scoped.effect("keeps each concurrent request's locale to itself", () =>
      Effect.gen(function* () {
        const { server, hello } = yield* app({ strategy: ["cookie", "header", "baseLocale"] });
        const handle = (cookie: string, delay: number) =>
          send(() =>
            server.middleware(
              new Request("https://example.com/", { headers: { cookie } }),
              async ({ locale }) => {
                const before = hello({ name: "A" }, { bidiIsolation: "none" });
                await new Promise((resolve) => setTimeout(resolve, delay));
                const after = hello({ name: "A" }, { bidiIsolation: "none" });
                return new Response(`${locale} ${before} ${after}`);
              },
            ),
          ).pipe(Effect.flatMap((response) => send(() => response.text())));
        const bodies = yield* Effect.all(
          Array.map(
            [
              ["l10n-locale=de", 30],
              ["l10n-locale=ar", 10],
              ["", 20],
              ["l10n-locale=de", 5],
            ] as const,
            ([cookie, delay]) => handle(cookie, delay),
          ),
          { concurrency: "unbounded" },
        );
        assert.deepStrictEqual(bodies, [
          "de Hallo A Hallo A",
          "ar مرحبا A مرحبا A",
          "en Hello A Hello A",
          "de Hallo A Hallo A",
        ]);
        // Outside a request, the base locale.
        assert.strictEqual(hello({ name: "A" }, { bidiIsolation: "none" }), "Hello A");
        assert.strictEqual(
          server.withLocale("de", () => hello({ name: "A" }, { bidiIsolation: "none" })),
          "Hallo A",
        );
      }),
    );

    scoped.effect("passes the request's locale and its direction to resolve", () =>
      Effect.gen(function* () {
        const { server } = yield* app({ strategy: ["cookie", "baseLocale"] });
        const seen: Array<readonly [string, string]> = [];
        const handle = (cookie: string) =>
          send(() =>
            server.middleware(
              new Request("https://example.com/", { headers: { cookie } }),
              ({ locale, dir }) => {
                seen.push([locale, dir]);
                return ok();
              },
            ),
          );
        yield* handle("l10n-locale=ar");
        yield* handle("l10n-locale=de");
        yield* handle("");
        assert.deepStrictEqual(seen, [
          ["ar", "rtl"],
          ["de", "ltr"],
          ["en", "ltr"],
        ]);
      }),
    );

    scoped.effect("redirects a GET to the URL of the locale it resolved", () =>
      Effect.gen(function* () {
        const { server } = yield* app({ strategy: ["cookie", "url", "baseLocale"] });
        const get = (url: string, cookie: string, options?: { readonly redirect?: boolean }) =>
          send(() => server.middleware(new Request(url, { headers: { cookie } }), ok, options));
        const redirected = yield* get("https://example.com/about", "l10n-locale=de");
        assert.strictEqual(redirected.status, 307);
        assert.strictEqual(redirected.headers.get("location"), "https://example.com/de/about");
        const staying = yield* get("https://example.com/de/about", "l10n-locale=de");
        assert.strictEqual(staying.status, 200);
        const fromUrl = yield* get("https://example.com/ar/about", "");
        assert.strictEqual(fromUrl.status, 200);
        const unredirected = yield* get("https://example.com/about", "l10n-locale=de", {
          redirect: false,
        });
        assert.strictEqual(unredirected.status, 200);
      }),
    );
  });
});

describe("SSR middleware without Node's builtins", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.layer(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer))((scoped) => {
    scoped.effect("imports nothing from node:", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* writeTree(yield* emit(sources, { strategy: ["cookie", "baseLocale"] }));
        const source = yield* fs.readFileString(path.join(dir, "server.js"));
        assert.deepStrictEqual(
          Array.map(
            globalThis.Array.from(source.matchAll(/(?:from|import\s*\()\s*["']([^"']+)/g)),
            (match) => match[1],
          ),
          ["./runtime.js"],
        );
      }),
    );

    scoped.effect("passes the locale and keeps it current for synchronous code", () =>
      Effect.gen(function* () {
        vi.spyOn(process, "getBuiltinModule").mockReturnValue(undefined);
        const { server, hello } = yield* app({ strategy: ["cookie", "baseLocale"] });
        const body = yield* send(() =>
          server.middleware(
            new Request("https://example.com/", { headers: { cookie: "l10n-locale=de" } }),
            ({ locale }) =>
              new Response(
                `${locale} ${hello({ name: "A" }, { bidiIsolation: "none" })} ${hello({ name: "A" }, { locale, bidiIsolation: "none" })}`,
              ),
          ),
        ).pipe(Effect.flatMap((response) => send(() => response.text())));
        assert.strictEqual(body, "de Hallo A Hallo A");
        assert.strictEqual(
          server.withLocale("de", () => hello({ name: "A" }, { bidiIsolation: "none" })),
          "Hallo A",
        );
        assert.strictEqual(hello({ name: "A" }, { bidiIsolation: "none" }), "Hello A");
      }),
    );

    scoped.effect("prefers AsyncContext.Variable where the runtime has it", () =>
      Effect.gen(function* () {
        const { AsyncLocalStorage } = process.getBuiltinModule("node:async_hooks");
        interface Current {
          readonly locale: string;
        }
        const runs: Array<string> = [];
        class Variable {
          readonly #storage = new AsyncLocalStorage<Current>();
          run<A>(value: Current, transform: () => A): A {
            runs.push(value.locale);
            return this.#storage.run(value, transform);
          }
          get() {
            return this.#storage.getStore();
          }
        }
        vi.stubGlobal("AsyncContext", { Variable });
        const { server, hello } = yield* app({ strategy: ["cookie", "baseLocale"] });
        const body = yield* send(() =>
          server.middleware(
            new Request("https://example.com/", { headers: { cookie: "l10n-locale=ar" } }),
            async () => {
              await new Promise((resolve) => setTimeout(resolve, 5));
              return new Response(hello({ name: "A" }, { bidiIsolation: "none" }));
            },
          ),
        ).pipe(Effect.flatMap((response) => send(() => response.text())));
        assert.strictEqual(body, "مرحبا A");
        assert.deepStrictEqual(runs, ["ar"]);
      }),
    );
  });
});
