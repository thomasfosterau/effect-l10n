import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { assert, describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import { afterEach, vi } from "vite-plus/test";
import { emit, importFrom, writeTree } from "./__fixtures__/harness";
import type { Options } from "./WebTarget";

interface Runtime {
  readonly locales: ReadonlyArray<string>;
  readonly getLocale: () => string;
  readonly localeName: (locale: string, options?: { readonly in?: string }) => string;
  readonly localeDirection: (locale?: string) => "ltr" | "rtl";
  readonly invalidateLocale: () => void;
  readonly setLocale: (locale: string, options?: { readonly reload?: boolean }) => void;
  readonly negotiate: (requested: ReadonlyArray<string>) => string | undefined;
  readonly overwriteGetLocale: (fn: () => string) => () => void;
  readonly overwriteSetLocale: (fn: (locale: string) => void) => () => void;
  readonly onLocaleChange: (listener: (locale: string) => void) => () => void;
  readonly extractLocaleFromRequest: (request: Request) => string;
  readonly extractLocaleFromUrl: (url: string) => string | undefined;
  readonly localizeHref: (href: string, options?: { readonly locale?: string }) => string;
  readonly deLocalizeHref: (href: string) => string;
  readonly localizeUrl: (url: string, options?: { readonly locale?: string }) => URL;
  readonly alternates: (url: string) => ReadonlyArray<{ hreflang: string; href: string }>;
  readonly defineCustomClientStrategy: (
    name: string,
    handler: { getLocale: () => string | undefined; setLocale?: (l: string) => void },
  ) => void;
  readonly defineCustomServerStrategy: (
    name: string,
    handler: { getLocale: (request: Request) => string | undefined },
  ) => void;
}

const sources = [{ id: "hello", locales: { en: "Hello", de: "Hallo", ar: "Hello" } }];

/** A fresh runtime, so no state carries over from another test. */
const runtime = Effect.fn("runtime")(function* (options: typeof Options.Encoded) {
  const path = yield* Path.Path;
  const dir = yield* writeTree(yield* emit(sources, options));
  return yield* importFrom<Runtime>(path.join(dir, "runtime.js"));
});

/** Browser globals: a cookie jar, `localStorage`, `navigator` and `location`. */
const browser = (state: {
  readonly cookie?: string;
  readonly storage?: string;
  readonly languages?: ReadonlyArray<string>;
  readonly href?: string;
}) => {
  const jar = new Map<string, string>();
  const cookieReads = { count: 0 };
  if (state.cookie !== undefined) jar.set("l10n-locale", state.cookie);
  const storage = new Map<string, string>();
  if (state.storage !== undefined) storage.set("l10n-locale", state.storage);
  const location = { href: state.href ?? "https://example.com/", reload: vi.fn<() => void>() };
  const history = { pushState: vi.fn<(state: null, unused: string, url: string) => void>() };
  vi.stubGlobal("document", {
    get cookie() {
      cookieReads.count++;
      return Array.join(
        Array.map(globalThis.Array.from(jar), ([key, value]) => `${key}=${value}`),
        "; ",
      );
    },
    set cookie(value: string) {
      const [pair = ""] = value.split(";");
      const at = pair.indexOf("=");
      jar.set(pair.slice(0, at), pair.slice(at + 1));
    },
  });
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  vi.stubGlobal("navigator", { languages: state.languages ?? [], language: "" });
  vi.stubGlobal("location", location);
  vi.stubGlobal("history", history);
  return { jar, cookieReads, storage, location, history };
};

afterEach(() => {
  vi.unstubAllGlobals();
});

const all = {
  strategy: ["url", "cookie", "localStorage", "preferredLanguage", "baseLocale"],
} as const;

describe("runtime", () => {
  it.layer(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer))((scoped) => {
    scoped.effect("resolves the first strategy that names a locale, in order", () =>
      Effect.gen(function* () {
        const rt = yield* runtime(all);
        const cases: ReadonlyArray<readonly [Parameters<typeof browser>[0], string]> = [
          [
            { href: "https://example.com/de/x", cookie: "ar", storage: "ar", languages: ["ar"] },
            "de",
          ],
          // The base locale has no prefix, so an unprefixed URL names it.
          [{ href: "https://example.com/x", cookie: "ar" }, "en"],
        ];
        Array.forEach(cases, ([state, expected]) => {
          browser(state);
          assert.strictEqual(rt.getLocale(), expected);
          vi.unstubAllGlobals();
        });
        const later = yield* runtime({
          strategy: ["cookie", "localStorage", "preferredLanguage", "baseLocale"],
        });
        const matrix: ReadonlyArray<readonly [Parameters<typeof browser>[0], string]> = [
          [{ cookie: "ar", storage: "de", languages: ["de"] }, "ar"],
          [{ cookie: "fr", storage: "de", languages: ["ar"] }, "de"],
          [{ storage: "xx", languages: ["fr-CA", "de-AT"] }, "de"],
          [{ languages: ["fr"] }, "en"],
          [{}, "en"],
        ];
        Array.forEach(matrix, ([state, expected], index) => {
          browser(state);
          later.invalidateLocale();
          assert.strictEqual(later.getLocale(), expected, `case ${index}`);
          vi.unstubAllGlobals();
        });
      }),
    );

    scoped.effect("names locales in the current locale or another", () =>
      Effect.gen(function* () {
        const rt = yield* runtime({ strategy: ["baseLocale"] });
        assert.strictEqual(rt.localeName("de"), "German");
        assert.strictEqual(rt.localeName("en-AU"), "English (Australia)");
        assert.strictEqual(rt.localeName("de", { in: "de" }), "Deutsch");
        assert.strictEqual(rt.localeName("not a tag"), "not a tag");
      }),
    );

    scoped.effect("gives a locale's text direction, the current locale's by default", () =>
      Effect.gen(function* () {
        const rt = yield* runtime({ strategy: ["globalVariable", "baseLocale"] });
        assert.strictEqual(rt.localeDirection("ar"), "rtl");
        assert.strictEqual(rt.localeDirection("de"), "ltr");
        assert.strictEqual(rt.localeDirection(), "ltr");
        rt.setLocale("ar", { reload: false });
        assert.strictEqual(rt.localeDirection(), "rtl");
        rt.setLocale("de", { reload: false });
        assert.strictEqual(rt.localeDirection(), "ltr");
      }),
    );

    scoped.effect("falls back to the base locale on a server, with no browser globals", () =>
      Effect.gen(function* () {
        const rt = yield* runtime(all);
        assert.strictEqual(rt.getLocale(), "en");
        rt.setLocale("de");
        assert.strictEqual(rt.negotiate(["de-CH-1996", "en"]), "de");
        assert.isUndefined(rt.negotiate(["fr"]));
      }),
    );

    scoped.effect("sets the locale in each strategy, notifies and reloads", () =>
      Effect.gen(function* () {
        const rt = yield* runtime({ strategy: ["cookie", "localStorage", "globalVariable"] });
        const { jar, storage, location } = browser({});
        const seen: Array<string> = [];
        const stop = rt.onLocaleChange((line) => seen.push(line));
        rt.setLocale("de");
        assert.strictEqual(jar.get("l10n-locale"), "de");
        assert.strictEqual(storage.get("l10n-locale"), "de");
        assert.strictEqual(rt.getLocale(), "de");
        assert.strictEqual(location.reload.mock.calls.length, 1);
        rt.setLocale("ar", { reload: false });
        assert.strictEqual(location.reload.mock.calls.length, 1);
        rt.setLocale("xx");
        stop();
        rt.setLocale("en", { reload: false });
        assert.deepStrictEqual(seen, ["de", "ar"]);
      }),
    );

    scoped.effect("reads the strategies once until the locale changes", () =>
      Effect.gen(function* () {
        const rt = yield* runtime({
          strategy: ["cookie", "globalVariable", "preferredLanguage", "baseLocale"],
        });
        const { jar, cookieReads } = browser({ languages: ["de"] });
        Array.forEach(Array.range(1, 200), () => assert.strictEqual(rt.getLocale(), "de"));
        assert.strictEqual(cookieReads.count, 1);
        rt.setLocale("ar", { reload: false });
        assert.strictEqual(rt.getLocale(), "ar");
        assert.strictEqual(rt.getLocale(), "ar");
        assert.strictEqual(cookieReads.count, 2);
        // A change no setter saw, such as a cookie from a response, needs invalidating.
        jar.set("l10n-locale", "de");
        assert.strictEqual(rt.getLocale(), "ar");
        rt.invalidateLocale();
        assert.strictEqual(rt.getLocale(), "de");
        assert.strictEqual(cookieReads.count, 3);
        rt.overwriteGetLocale(() => "en");
        assert.strictEqual(rt.getLocale(), "en");
        assert.strictEqual(cookieReads.count, 3);
      }),
    );

    scoped.effect("follows navigation with the url strategy", () =>
      Effect.gen(function* () {
        const rt = yield* runtime({
          strategy: ["url", "cookie", "baseLocale"],
          url: { prefixBaseLocale: true },
        });
        const { location, history, cookieReads } = browser({
          href: "https://example.com/de/about",
          cookie: "ar",
        });
        history.pushState.mockImplementation((_state, _unused, url) => {
          location.href = url;
        });
        assert.strictEqual(rt.getLocale(), "de");
        assert.strictEqual(rt.getLocale(), "de");
        // pushState, as a client-side router navigates.
        history.pushState(null, "", "https://example.com/about");
        assert.strictEqual(rt.getLocale(), "ar");
        assert.strictEqual(cookieReads.count, 1);
        // popstate: the back button restores the previous URL.
        location.href = "https://example.com/de/about";
        assert.strictEqual(rt.getLocale(), "de");
        assert.strictEqual(rt.getLocale(), "de");
        assert.strictEqual(cookieReads.count, 1);
      }),
    );

    scoped.effect("navigates to the localised URL with the url strategy", () =>
      Effect.gen(function* () {
        const rt = yield* runtime({ strategy: ["url", "baseLocale"] });
        const { location, history } = browser({ href: "https://example.com/about?q=1" });
        rt.setLocale("de", { reload: false });
        assert.deepStrictEqual(
          history.pushState.mock.calls[0]?.[2],
          "https://example.com/de/about?q=1",
        );
        rt.setLocale("ar");
        assert.strictEqual(location.href, "https://example.com/ar/about?q=1");
        assert.strictEqual(location.reload.mock.calls.length, 0);
      }),
    );

    scoped.effect("lets an application replace getting and setting the locale", () =>
      Effect.gen(function* () {
        const rt = yield* runtime({});
        const set: Array<string> = [];
        rt.overwriteGetLocale(() => "ar");
        rt.overwriteSetLocale((line) => set.push(line));
        assert.strictEqual(rt.getLocale(), "ar");
        rt.setLocale("de");
        assert.deepStrictEqual(set, ["de"]);
      }),
    );

    scoped.effect("puts back what an override replaced", () =>
      Effect.gen(function* () {
        const rt = yield* runtime({ strategy: ["globalVariable", "baseLocale"] });
        const set: Array<string> = [];
        rt.overwriteSetLocale((line) => set.push(`outer ${line}`));
        const restoreOuter = rt.overwriteGetLocale(() => "ar");
        const restoreGet = rt.overwriteGetLocale(() => "de");
        const restoreSet = rt.overwriteSetLocale((line) => set.push(`inner ${line}`));
        assert.strictEqual(rt.getLocale(), "de");
        rt.setLocale("en");
        restoreGet();
        restoreSet();
        assert.strictEqual(rt.getLocale(), "ar");
        rt.setLocale("en");
        assert.deepStrictEqual(set, ["inner en", "outer en"]);
        restoreOuter();
        assert.strictEqual(rt.getLocale(), "en");
      }),
    );

    scoped.effect("reads custom strategies on the client and the server", () =>
      Effect.gen(function* () {
        const rt = yield* runtime({ strategy: ["custom-session", "baseLocale"] });
        const stored: Array<string> = [];
        let session: string | undefined;
        rt.defineCustomClientStrategy("session", {
          getLocale: () => session,
          setLocale: (line) => stored.push(line),
        });
        rt.defineCustomServerStrategy("session", {
          getLocale: (request) => request.headers.get("x-locale") ?? undefined,
        });
        assert.strictEqual(rt.getLocale(), "en");
        session = "ar";
        assert.strictEqual(rt.getLocale(), "en");
        rt.invalidateLocale();
        assert.strictEqual(rt.getLocale(), "ar");
        rt.setLocale("de", { reload: false });
        assert.deepStrictEqual(stored, ["de"]);
        const request = new Request("https://example.com/", { headers: { "x-locale": "de" } });
        assert.strictEqual(rt.extractLocaleFromRequest(request), "de");
      }),
    );

    scoped.effect("reads a request's URL, cookie and Accept-Language in order", () =>
      Effect.gen(function* () {
        const rt = yield* runtime({
          strategy: ["url", "cookie", "header", "baseLocale"],
          url: { prefixBaseLocale: true },
        });
        const request = (url: string, headers: Record.ReadonlyRecord<string, string>) =>
          rt.extractLocaleFromRequest(new Request(url, { headers }));
        assert.strictEqual(request("https://example.com/ar/x", { cookie: "l10n-locale=de" }), "ar");
        assert.strictEqual(
          request("https://example.com/x", { cookie: "a=1; l10n-locale=de" }),
          "de",
        );
        assert.strictEqual(
          request("https://example.com/x", { "accept-language": "fr;q=1, de-AT;q=0.9, ar;q=0.8" }),
          "de",
        );
        assert.strictEqual(
          request("https://example.com/x", { "accept-language": "ar;q=0.5, de;q=0" }),
          "ar",
        );
        assert.strictEqual(request("https://example.com/x", {}), "en");
      }),
    );

    scoped.effect("treats a malformed cookie as absent and tries the next strategy", () =>
      Effect.gen(function* () {
        const client = yield* runtime({ strategy: ["cookie", "localStorage", "baseLocale"] });
        browser({ cookie: "%E0", storage: "de" });
        assert.strictEqual(client.getLocale(), "de");
        vi.unstubAllGlobals();

        const server = yield* runtime({ strategy: ["cookie", "header", "baseLocale"] });
        const request = new Request("https://example.com/x", {
          headers: { cookie: "l10n-locale=%E0", "accept-language": "de" },
        });
        assert.strictEqual(server.extractLocaleFromRequest(request), "de");
      }),
    );

    scoped.effect("localises and de-localises URLs by path prefix", () =>
      Effect.gen(function* () {
        const rt = yield* runtime({
          strategy: ["url", "baseLocale"],
          url: { pathnames: { "/about": { de: "/ueber-uns" } } },
        });
        assert.strictEqual(
          rt.localizeHref("/about?q=1#top", { locale: "de" }),
          "/de/ueber-uns?q=1#top",
        );
        assert.strictEqual(rt.localizeHref("/", { locale: "ar" }), "/ar/");
        assert.strictEqual(rt.localizeHref("/de/ueber-uns", { locale: "en" }), "/about");
        assert.strictEqual(rt.deLocalizeHref("/ar/about"), "/about");
        assert.strictEqual(
          rt.localizeUrl("https://example.com/DE/ueber-uns", { locale: "ar" }).href,
          "https://example.com/ar/about",
        );
        assert.strictEqual(rt.extractLocaleFromUrl("https://example.com/de"), "de");
        assert.strictEqual(rt.extractLocaleFromUrl("https://example.com/deutsch"), "en");
        assert.deepStrictEqual(rt.alternates("https://example.com/de/ueber-uns"), [
          { hreflang: "en", href: "https://example.com/about" },
          { hreflang: "de", href: "https://example.com/de/ueber-uns" },
          { hreflang: "ar", href: "https://example.com/ar/about" },
          { hreflang: "x-default", href: "https://example.com/about" },
        ]);
        const prefixed = yield* runtime({ strategy: ["url"], url: { prefixBaseLocale: true } });
        assert.strictEqual(prefixed.localizeHref("/x", { locale: "en" }), "/en/x");
        assert.isUndefined(prefixed.extractLocaleFromUrl("https://example.com/x"));
      }),
    );

    scoped.effect("localises URLs by domain", () =>
      Effect.gen(function* () {
        const rt = yield* runtime({
          strategy: ["url", "baseLocale"],
          url: { mode: "domain", domains: { en: "example.com", de: "example.de" } },
        });
        browser({ href: "https://example.com/start" });
        assert.strictEqual(rt.localizeHref("/x", { locale: "de" }), "https://example.de/x");
        assert.strictEqual(rt.localizeHref("/x", { locale: "en" }), "/x");
        assert.strictEqual(rt.deLocalizeHref("https://example.de/x"), "https://example.com/x");
        assert.strictEqual(rt.extractLocaleFromUrl("https://example.de/"), "de");
        assert.strictEqual(rt.getLocale(), "en");
      }),
    );

    scoped.effect.skipIf(Predicate.isUndefined(globalThis.URLPattern))(
      "localises and de-localises URLs by URLPattern routes",
      () =>
        Effect.gen(function* () {
          const rt = yield* runtime({
            strategy: ["url", "baseLocale"],
            url: {
              mode: "pattern",
              patterns: [
                {
                  pattern: "/blog/:slug",
                  localized: { de: "/de/artikel/:slug", ar: "/ar/blog/:slug", en: "/blog/:slug" },
                },
                {
                  pattern: "/items/:id(\\d+){/:tab}?",
                  localized: {
                    de: "/de/dinge/:id(\\d+){/:tab}?",
                    ar: "/ar/items/:id(\\d+){/:tab}?",
                  },
                },
                { pattern: "/files/*", localized: { de: "/de/dateien/*" } },
                {
                  pattern: "/:path(.*)?",
                  localized: { de: "/de/:path(.*)?", ar: "/ar/:path(.*)?", en: "/:path(.*)?" },
                },
              ],
            },
          });
          const cases: ReadonlyArray<readonly [string, string, string]> = [
            ["/blog/hello?q=1#top", "de", "/de/artikel/hello?q=1#top"],
            ["/de/artikel/hello", "ar", "/ar/blog/hello"],
            ["/de/artikel/hello", "en", "/blog/hello"],
            ["/items/42", "de", "/de/dinge/42"],
            ["/items/42/reviews", "de", "/de/dinge/42/reviews"],
            ["/de/dinge/42/reviews", "ar", "/ar/items/42/reviews"],
            // `en` lists no pattern for the route, so it keeps the canonical one.
            ["/de/dinge/7", "en", "/items/7"],
            ["/files/a/b.txt", "de", "/de/dateien/a/b.txt"],
            ["/about/team", "de", "/de/about/team"],
            ["/", "de", "/de"],
            ["/de", "en", "/"],
            ["/ar/about", "de", "/de/about"],
          ];
          Array.forEach(cases, ([href, locale, expected]) =>
            assert.strictEqual(rt.localizeHref(href, { locale }), expected, `${href} in ${locale}`),
          );
          assert.strictEqual(rt.deLocalizeHref("/de/artikel/hello"), "/blog/hello");
          assert.strictEqual(rt.deLocalizeHref("/ar/items/3"), "/items/3");
          assert.strictEqual(rt.extractLocaleFromUrl("https://example.com/de/artikel/x"), "de");
          assert.strictEqual(rt.extractLocaleFromUrl("https://example.com/ar"), "ar");
          assert.strictEqual(rt.extractLocaleFromUrl("https://example.com/blog/x"), "en");
          assert.deepStrictEqual(rt.alternates("https://example.com/de/artikel/x"), [
            { hreflang: "en", href: "https://example.com/blog/x" },
            { hreflang: "de", href: "https://example.com/de/artikel/x" },
            { hreflang: "ar", href: "https://example.com/ar/blog/x" },
            { hreflang: "x-default", href: "https://example.com/blog/x" },
          ]);
          browser({ href: "https://example.com/de/artikel/x" });
          assert.strictEqual(rt.getLocale(), "de");
          const unmatched = yield* runtime({
            strategy: ["url", "baseLocale"],
            url: { mode: "pattern", patterns: [{ pattern: "/a", localized: { de: "/de/a" } }] },
          });
          assert.strictEqual(unmatched.localizeHref("/b", { locale: "de" }), "/b");
          assert.isUndefined(unmatched.extractLocaleFromUrl("https://example.com/b"));
        }),
    );

    scoped.effect("fails clearly when the URLPattern global is missing in pattern mode", () =>
      Effect.gen(function* () {
        vi.stubGlobal("URLPattern", undefined);
        const rt = yield* runtime({
          strategy: ["url", "baseLocale"],
          url: { mode: "pattern", patterns: [{ pattern: "/a", localized: { de: "/de/a" } }] },
        });
        assert.throws(() => rt.localizeHref("/a", { locale: "de" }), /URLPattern/);
      }),
    );
  });
});
