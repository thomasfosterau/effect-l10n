// `vp test bench --run --reporter=verbose` in packages/web. Prints what a visitor downloads for
// each library at 2, 10 and 40 locales, with short and long text, and the
// format throughput in Chromium, then benchmarks formatting the app's twenty
// messages once per iteration in Node.
import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import * as Arr from "effect/Array";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import { test } from "vite-plus/test";
import {
  allLocales,
  browserThroughput,
  type Length,
  libraries,
  load,
  size,
  type Strategies,
} from "./fixtures";

const counts = [2, 10, 40] as const;

const lengths: ReadonlyArray<Length> = ["short", "long"];

const measure = Effect.forEach(
  Arr.cartesian(lengths, counts),
  ([length, count]) =>
    Effect.forEach(
      R.toEntries(libraries),
      ([name, make]) =>
        Effect.gen(function* () {
          const app = yield* make(length, Arr.take(allLocales, count));
          const { bytes, requests } = yield* size(app);
          const format = yield* load(app);
          return { length, count, name, bytes, requests, format };
        }),
      { concurrency: 1 },
    ),
  { concurrency: 1 },
).pipe(Effect.map(Arr.flatten));

type Result = Effect.Success<typeof measure>[number];

// Every library formats the same strings, bidi isolates aside.
const formatted = (r: Result) =>
  Arr.join(
    Arr.map(r.format(), (s) => s.replaceAll(/[⁦-⁩]/g, "")),
    "\n",
  );

const report = (results: ReadonlyArray<Result>) =>
  Console.log(
    Arr.join(
      [
        "| Text | Locales | Library | Gzipped for one locale | Requests |",
        "| ---- | ------: | ------- | ---------------------: | -------: |",
        ...Arr.map(
          results,
          (r) =>
            `| ${r.length} | ${r.count} | ${r.name} | ${(r.bytes / 1024).toFixed(1)} kB | ${r.requests} |`,
        ),
        "",
        `Outputs that differ from effect-l10n's: ${
          Arr.join(
            Arr.map(
              Arr.filter(results, (r) =>
                Option.exists(
                  Arr.findFirst(results, (o) => o.length === r.length && o.count === r.count),
                  (first) => formatted(first) !== formatted(r),
                ),
              ),
              (r) => `${r.name} (${r.length}, ${r.count})`,
            ),
            ", ",
          ) || "none"
        }`,
      ],
      "\n",
    ),
  );

const strategies: ReadonlyArray<Strategies> = ["global", "default"];

// In Chromium, with the 10-locale app, where the strategies read real
// browser state: a cookie, `navigator.languages`.
const inBrowser = Effect.forEach(
  strategies,
  (strategy) =>
    Effect.gen(function* () {
      const apps = yield* Effect.all(
        Arr.map(R.values(libraries), (make) => make("short", Arr.take(allLocales, 10), strategy)),
        { concurrency: 1 },
      );
      const rates = yield* browserThroughput(apps);
      return `| ${strategy} | ${Arr.join(
        Arr.map(rates, (n) => Math.round(n).toLocaleString("en")),
        " | ",
      )} |`;
    }),
  { concurrency: 1 },
).pipe(
  Effect.flatMap((rows) =>
    Console.log(
      Arr.join(
        [
          `| Strategies | ${Arr.join(R.keys(libraries), " | ")} |`,
          `| ---------- |${Arr.join(
            Arr.map(R.keys(libraries), () => " ---: "),
            "|",
          )}|`,
          ...rows,
        ],
        "\n",
      ),
    ),
  ),
);

const results = await Effect.runPromise(
  measure.pipe(
    Effect.tap(report),
    Effect.tap(() => inBrowser),
    Effect.scoped,
    Effect.provide(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer)),
  ),
);

// Throughput doesn't depend on the text's length, so only short text is timed.
Arr.forEach(counts, (count) =>
  test(`format 20 messages, ${count} locales`, async ({ bench }) => {
    await bench.compare(
      ...Arr.map(
        Arr.filter(results, (r) => r.count === count && r.length === "short"),
        (r) => bench(r.name, () => void r.format()),
      ),
    );
  }),
);
