// `vp test bench --run --reporter=verbose` in packages/web. Prints what a visitor downloads for
// each library at 2, 10 and 40 locales, with short and long text, and the
// format throughput in Chromium, then benchmarks formatting the app's twenty
// messages once per iteration in Node.
import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import * as Array from "effect/Array";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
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
  Array.cartesian(lengths, counts),
  ([length, count]) =>
    Effect.forEach(
      Record.toEntries(libraries),
      ([name, make]) =>
        Effect.gen(function* () {
          const app = yield* make(length, Array.take(allLocales, count));
          const { bytes, requests } = yield* size(app);
          const format = yield* load(app);

          return { length, count, name, bytes, requests, format };
        }),
      { concurrency: 1 },
    ),
  { concurrency: 1 },
).pipe(Effect.map(Array.flatten));

type Result = Effect.Success<typeof measure>[number];

// Every library formats the same strings, bidi isolates aside.
const formatted = (result: Result) =>
  Array.join(
    Array.map(result.format(), (text) => text.replaceAll(/[⁦-⁩]/g, "")),
    "\n",
  );

const report = (results: ReadonlyArray<Result>) =>
  Console.log(
    Array.join(
      [
        "| Text | Locales | Library | Gzipped for one locale | Requests |",
        "| ---- | ------: | ------- | ---------------------: | -------: |",
        ...Array.map(
          results,
          (result) =>
            `| ${result.length} | ${result.count} | ${result.name} | ${(result.bytes / 1024).toFixed(1)} kB | ${result.requests} |`,
        ),
        "",
        `Outputs that differ from effect-l10n's: ${
          Array.join(
            Array.map(
              Array.filter(results, (result) =>
                Option.exists(
                  Array.findFirst(
                    results,
                    (options) => options.length === result.length && options.count === result.count,
                  ),
                  (first) => formatted(first) !== formatted(result),
                ),
              ),
              (result) => `${result.name} (${result.length}, ${result.count})`,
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
        Array.map(Record.values(libraries), (make) =>
          make("short", Array.take(allLocales, 10), strategy),
        ),
        { concurrency: 1 },
      );
      const rates = yield* browserThroughput(apps);

      return `| ${strategy} | ${Array.join(
        Array.map(rates, (rate) => Math.round(rate).toLocaleString("en")),
        " | ",
      )} |`;
    }),
  { concurrency: 1 },
).pipe(
  Effect.flatMap((rows) =>
    Console.log(
      Array.join(
        [
          `| Strategies | ${Array.join(Record.keys(libraries), " | ")} |`,
          `| ---------- |${Array.join(
            Array.map(Record.keys(libraries), () => " ---: "),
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
Array.forEach(counts, (count) =>
  test(`format 20 messages, ${count} locales`, async ({ bench }) => {
    await bench.compare(
      ...Array.map(
        Array.filter(results, (result) => result.count === count && result.length === "short"),
        (result) => bench(result.name, () => void result.format()),
      ),
    );
  }),
);
