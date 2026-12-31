import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { afterEach, assert, describe, it, vi } from "@effect/vitest";
import * as Testing from "@thomasfosterau/effect-l10n/compiler/Testing";
import { formatToString } from "@thomasfosterau/effect-l10n/messageformat/Formatter";
import { parse } from "@thomasfosterau/effect-l10n/messageformat/Parser";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { type Compiled, importFrom, load } from "./__fixtures__/harness";
import type { Options } from "./WebTarget";

interface Runtime {
  readonly defaultTimeZone: string | undefined;
  readonly getTimeZone: () => string | undefined;
  readonly setTimeZone: (timeZone: string | undefined) => void;
  readonly overwriteGetTimeZone: (fn: () => string | undefined) => void;
}

interface Server {
  readonly middleware: (
    request: Request,
    resolve: (args: { readonly timeZone: string | undefined }) => Response | Promise<Response>,
    options?: { readonly timeZone?: string | ((request: Request) => string | undefined) },
  ) => Promise<Response>;
  readonly withLocale: <A>(locale: string, f: () => A) => A;
  readonly withTimeZone: <A>(timeZone: string | undefined, f: () => A) => A;
}

class RequestFailed extends Schema.TaggedError<RequestFailed, { readonly brand: unique symbol }>()(
  "RequestFailed",
  { cause: Schema.Unknown },
) {}

const sources = {
  plain: "{$when :datetime dateLength=long timePrecision=second}",
  own: "{$when :datetime timePrecision=second timeZone=|Asia/Tokyo|}",
  input: "{$when :datetime timePrecision=second timeZone=input}",
  chained: ".local $d = {$when :datetime} {{{$d :date} {$d :time timePrecision=second}}}",
  literal: "{|2026-03-29T01:30:00| :datetime timePrecision=second}",
};

const app = Effect.fn("app")(function* (
  settings: Testing.Settings = {},
  options: typeof Options.Encoded = {},
) {
  const path = yield* Path.Path;
  const { dir, messages } = yield* load(
    Array.map(Record.toEntries(sources), ([id, en]) => ({ id, locales: { en } })),
    options,
    settings,
  );
  const runtime = yield* importFrom<Runtime>(path.join(dir, "runtime.js"));
  const server = yield* importFrom<Server>(path.join(dir, "server.js"));

  const message = (id: keyof typeof sources): Effect.Effect<Compiled> =>
    Effect.orDie(Effect.fromOption(Record.get(messages, id)));
  return { runtime, server, message, plain: yield* message("plain") };
});

const send = <A>(transform: () => Promise<A>) =>
  Effect.tryPromise({ try: transform, catch: (cause) => new RequestFailed({ cause }) });

const instant = "2026-01-02T15:04:06Z";

// London and New York go forward and back; Lord Howe by half an hour; Apia
// skipped a day; Kathmandu is a quarter hour off.
const zones = [
  "UTC",
  "Europe/London",
  "America/New_York",
  "Australia/Lord_Howe",
  "Pacific/Apia",
  "Asia/Kathmandu",
];

const literals = [
  instant,
  "2026-01-02",
  "2026-01-02T15:04:06",
  "2026-01-02T15:04:06.789",
  "2026-07-02T23:59:59+10:00",
  // Skipped and repeated on the clock in London, New York and Lord Howe.
  "2026-03-29T01:30:00",
  "2026-10-25T01:30:00",
  "2026-03-08T02:30:00",
  "2026-11-01T01:30:00",
  "2026-10-04T02:15:00",
  "2026-04-05T01:45:00",
  "2011-12-30T12:00:00",
  "1969-12-31T23:59:59.500",
  "1066-10-14T09:00:00",
  "0050-01-01T00:00:00",
];

const platform = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer, Testing.reference);

/** Runs with the host's own zone set, as a server or a browser elsewhere has it. */
const inHost = <A>(zone: string, transform: () => A): A => {
  vi.stubEnv("TZ", zone);
  assert.strictEqual(new Intl.DateTimeFormat().resolvedOptions().timeZone, zone);
  const result = transform();
  vi.unstubAllEnvs();
  return result;
};

const none = { bidiIsolation: "none" } as const;

describe("the time zone", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.layer(platform)((scoped) => {
    scoped.effect(
      "is the reference formatter's, in every zone",
      () =>
        Effect.gen(function* () {
          const { runtime, message } = yield* app();
          const mismatches = yield* Effect.forEach(
            Array.cartesian(
              Array.cartesian([undefined, ...zones], Record.keys(sources)),
              Array.map(literals, String),
            ),
            ([[timeZone, id], when]) =>
              Effect.gen(function* () {
                runtime.setTimeZone(timeZone);
                const compiled = yield* message(id);
                const actual = compiled({ when }, none);
                const { value } = yield* formatToString(yield* parse(sources[id]), {
                  locale: "en",
                  params: { when },
                  ...none,
                  ...Record.getSomes({ timeZone: Option.fromUndefinedOr(timeZone) }),
                });

                return actual === value ? [] : [{ timeZone, id, when, actual, expected: value }];
              }),
            { concurrency: 1 },
          );
          assert.deepStrictEqual(Array.flatten(mismatches), []);
        }),
      30_000,
    );

    scoped.effect("defaults to the project's, wherever the code runs", () =>
      Effect.gen(function* () {
        const { runtime, message } = yield* app({ timeZone: "Australia/Melbourne" });
        assert.strictEqual(runtime.getTimeZone(), "Australia/Melbourne");
        const compiled = yield* Effect.forEach(Record.keys(sources), message, { concurrency: 1 });
        const render = () =>
          Array.map(Array.cartesian(compiled, literals), ([format, when]) =>
            format({ when }, none),
          );
        const [first, ...rest] = Array.map(
          ["UTC", "America/Los_Angeles", "Pacific/Kiritimati"],
          (host) => inHost(host, render),
        );
        assert.include(first?.[0], "January 3, 2026");
        Array.forEach(rest, (text) => assert.deepStrictEqual(text, first));
      }),
    );

    scoped.effect("is the host's when nothing sets one", () =>
      Effect.gen(function* () {
        const hosts = [
          ["UTC", "January 2, 2026 at 3:04:06 PM"],
          ["Asia/Tokyo", "January 3, 2026 at 12:04:06 AM"],
        ] as const;
        yield* Effect.forEach(
          hosts,
          ([host, expected]) =>
            Effect.gen(function* () {
              // A fresh app: a formatter keeps the zone it was made in.
              const { runtime, plain } = yield* app();
              assert.isUndefined(runtime.getTimeZone());
              const text = inHost(host, () => plain({ when: instant }, none));
              assert.strictEqual(text.replaceAll("\u202F", " "), expected);
            }),
          { concurrency: 1 },
        );
      }),
    );

    scoped.effect("is the page's when it sets one Intl knows", () =>
      Effect.gen(function* () {
        const { runtime, plain, message } = yield* app({ timeZone: "UTC" });
        const own = yield* message("own");
        const at = () => plain({ when: instant }, none);
        const tokyo = own({ when: instant }, none);
        const initial = at();
        runtime.setTimeZone("asia/tokyo");
        assert.strictEqual(runtime.getTimeZone(), "Asia/Tokyo");
        assert.include(at(), "January 3, 2026");
        runtime.setTimeZone("America/New_York");
        assert.include(at(), "10:04:06");
        assert.strictEqual(own({ when: instant }, none), tokyo);
        runtime.setTimeZone("Not/A_Zone");
        assert.strictEqual(at(), initial);
        runtime.overwriteGetTimeZone(() => "Asia/Tokyo");
        assert.include(at(), "January 3, 2026");
      }),
    );

    scoped.effect("is each concurrent request's own", () =>
      Effect.gen(function* () {
        const { runtime, server, plain } = yield* app({ timeZone: "UTC" });
        const text = () => plain({ when: instant }, none).replaceAll("\u202F", " ");
        const handle = (zone: string, delay: number) =>
          send(() =>
            server.middleware(
              new Request("https://example.com/", { headers: { "x-time-zone": zone } }),
              async ({ timeZone }) => {
                const before = text();
                await new Promise((resolve) => setTimeout(resolve, delay));
                return new Response(`${timeZone} ${before === text()} ${text()}`);
              },
              { timeZone: (request) => request.headers.get("x-time-zone") ?? undefined },
            ),
          ).pipe(Effect.flatMap((response) => send(() => response.text())));
        const bodies = yield* Effect.all(
          [
            handle("Asia/Tokyo", 20),
            handle("America/New_York", 5),
            handle("Not/A_Zone", 10),
            handle("Asia/Tokyo", 1),
          ],
          { concurrency: "unbounded" },
        );
        assert.deepStrictEqual(bodies, [
          "Asia/Tokyo true January 3, 2026 at 12:04:06 AM",
          "America/New_York true January 2, 2026 at 10:04:06 AM",
          "UTC true January 2, 2026 at 3:04:06 PM",
          "Asia/Tokyo true January 3, 2026 at 12:04:06 AM",
        ]);
        assert.strictEqual(runtime.getTimeZone(), "UTC");
        const nested = server.withTimeZone("Asia/Tokyo", () =>
          server.withLocale("en", () => [
            runtime.getTimeZone(),
            server.withTimeZone(undefined, runtime.getTimeZone),
          ]),
        );
        assert.deepStrictEqual(nested, ["Asia/Tokyo", "UTC"]);
      }),
    );

    scoped.effect("reaches a project's own functions", () =>
      Effect.gen(function* () {
        const { messages } = yield* load(
          [{ id: "m", locales: { en: "{:x:zone}" } }],
          {
            functions: {
              "x:zone":
                "{ resolve: ({ timeZone }) => ({ type: 'string', value: timeZone, format: () => ({ type: 'string', value: timeZone }) }) }",
            },
          },
          { timeZone: "Asia/Tokyo" },
        );
        const compiled = yield* Effect.fromOption(Record.get(messages, "m"));
        assert.strictEqual(compiled({}, none), "Asia/Tokyo");
      }),
    );
  });
});
