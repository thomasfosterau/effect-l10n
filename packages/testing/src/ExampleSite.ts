/**
 * The end-to-end test every web framework example runs against its built
 * app: the same messages and URLs in each (`en` unprefixed, `de` under
 * `/de/`, `/about` as `/ueber-uns` in German), served by the framework's
 * own production server.
 *
 * @since 0.1.0
 */
import * as NodeChildProcessSpawner from "@effect/platform-node-shared/NodeChildProcessSpawner";
import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { assert, describe, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as ChildProcess from "effect/process/ChildProcess";
import * as Random from "effect/Random";
import * as Schedule from "effect/Schedule";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";

/**
 * How to start an example's production server on a port, which it also
 * gets as `PORT`.
 *
 * @since 0.1.0
 * @category models
 */
export interface Start {
  readonly command: string;
  readonly args: (port: number) => ReadonlyArray<string>;
  readonly cwd: string;
  readonly env?: Readonly<Record<string, string>>;
}

class Site extends Context.Service<Site, { readonly base: string }>()(
  "@thomasfosterau/effect-l10n-testing/ExampleSite/Site",
) {}

/**
 * A page, without following its redirect, and without the comments a
 * framework leaves for hydration (`<!--[-->`).
 */
const get = (url: string) =>
  Effect.gen(function* () {
    const response = yield* HttpClient.get(url);

    return {
      status: response.status,
      location: Option.fromUndefinedOr(response.headers["location"]),
      html: (yield* response.text).replaceAll(/<!--.*?-->/gs, ""),
    };
  });

const http = FetchHttpClient.layer.pipe(
  Layer.provide(Layer.succeed(FetchHttpClient.RequestInit, { redirect: "manual" })),
);

const serve = (start: Start) =>
  Layer.effect(
    Site,
    Effect.gen(function* () {
      const port = yield* Random.nextIntBetween(20_000, 60_000);
      yield* ChildProcess.make(start.command, [...start.args(port)], {
        cwd: start.cwd,
        env: { PORT: String(port), ...start.env },
        extendEnv: true,
        stdout: "inherit",
        stderr: "inherit",
      });
      const base = `http://localhost:${port}`;
      yield* get(base).pipe(Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 150 }));

      return { base };
    }),
  ).pipe(
    Layer.provideMerge(http),
    Layer.provide(NodeChildProcessSpawner.layer),
    Layer.provide(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer)),
  );

const pathOf = (location: Option.Option<string>, base: string) =>
  Option.match(location, { onNone: () => "", onSome: (line) => new URL(line, base).pathname });

/**
 * Starts the example's server before the suite and stops it after, and
 * checks server rendering in each locale, rich text, localised links and
 * the redirects to a URL in the request's locale.
 *
 * @since 0.1.0
 * @category testing
 */
export const describeSite = (start: Start): void => {
  describe("the example site", () => {
    it.layer(serve(start), { timeout: "60 seconds", excludeTestServices: true })((scoped) => {
      scoped.effect("renders the base locale without a prefix", () =>
        Effect.gen(function* () {
          const { base } = yield* Site;
          const { status, html } = yield* get(`${base}/`);
          assert.strictEqual(status, 200);
          assert.include(html, "Welcome, ");
          assert.match(html, /<strong[^>]*>3<\/strong> visits/);
          assert.match(html, /href="\/about"/);
        }),
      );

      scoped.effect("renders German under /de/, with localised links", () =>
        Effect.gen(function* () {
          const { base } = yield* Site;
          const { status, html } = yield* get(`${base}/de/`);
          assert.strictEqual(status, 200);
          assert.include(html, "Willkommen, ");
          assert.match(html, /<strong[^>]*>3<\/strong> Besuche/);
          assert.match(html, /href="\/de\/ueber-uns"/);
        }),
      );

      scoped.effect("routes a localised path to its page", () =>
        Effect.gen(function* () {
          const { base } = yield* Site;
          const { status, html } = yield* get(`${base}/de/ueber-uns`);
          assert.strictEqual(status, 200);
          assert.include(html, "Über uns");
        }),
      );

      scoped.effect("redirects a URL that isn't in its locale", () =>
        Effect.gen(function* () {
          const { base } = yield* Site;
          const canonical = yield* get(`${base}/de/about`);
          assert.strictEqual(canonical.status, 307);
          assert.strictEqual(pathOf(canonical.location, base), "/de/ueber-uns");
          const prefixed = yield* get(`${base}/en/about`);
          assert.strictEqual(prefixed.status, 307);
          assert.strictEqual(pathOf(prefixed.location, base), "/about");
        }),
      );
    });
  });
};
