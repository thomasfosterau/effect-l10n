import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { assert, describe, it } from "@effect/vitest";
import * as Testing from "@thomasfosterau/effect-l10n/compiler/Testing";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { build } from "vite-plus";
import { emit, writeTree } from "./__fixtures__/harness";
import type { Options } from "./WebTarget";

class BundleFailed extends Schema.TaggedError<BundleFailed, { readonly brand: unique symbol }>()(
  "BundleFailed",
  { cause: Schema.Unknown },
) {}

const Chunks = Schema.Struct({
  output: Schema.Array(Schema.Struct({ name: Schema.String, code: Schema.String })),
});

/** Gzipped size budgets in bytes, which CI enforces through this test. */
const budgets = {
  /** `runtime.js` with only the `baseLocale` strategy. */
  runtime: 2048,
  /** An app that imports one plain message. */
  oneMessage: 2048,
  /** An app that imports one plural message and all of `runtime.js`, with every strategy. */
  pluralWithStrategies: 4352,
  /** What ten regional locales with no text of their own add to an app with one message. */
  regions: 100,
};

const sources = [
  { id: "hello", locales: { en: "Hello {$name}", de: "Hallo {$name}" } },
  {
    id: "items",
    locales: {
      en: ".input {$count :integer} .match $count one {{One item}} * {{{$count} items}}",
      de: ".input {$count :integer} .match $count one {{Ein Artikel}} * {{{$count} Artikel}}",
    },
  },
  {
    id: "meeting",
    locales: {
      en: "Meeting on {$when :datetime dateFields=year-month-day-weekday}",
      de: "Besprechung am {$when :datetime dateFields=year-month-day-weekday}",
    },
  },
  {
    id: "price",
    locales: {
      en: "Price: {$amount :currency currency=EUR}",
      de: "Preis: {$amount :currency currency=EUR}",
    },
  },
];

/** Ten regional locales with no text of their own, as the compiler resolves them. */
const regions = [
  "en-AU",
  "en-GB",
  "en-CA",
  "en-NZ",
  "en-IE",
  "en-IN",
  "en-US",
  "en-ZA",
  "de-AT",
  "de-CH",
];

const withRegions = Array.map(sources, (source) => ({
  ...source,
  locales: {
    ...source.locales,
    ...Record.fromEntries(
      Array.map(
        regions,
        (region) =>
          [region, region.startsWith("de") ? source.locales.de : source.locales.en] as const,
      ),
    ),
  },
}));

/** Bundles and minifies `entry` against the emitted output; the chunk's code. */
const bundle = Effect.fn("bundle")(function* (
  options: typeof Options.Encoded,
  entry: string,
  messages: ReadonlyArray<Testing.Source> = sources,
) {
  const path = yield* Path.Path;
  const dir = yield* writeTree({
    ...(yield* emit(messages, options)),
    "entry.js": entry,
  });
  const output = yield* Effect.tryPromise({
    try: () =>
      build({
        root: dir,
        configFile: false,
        logLevel: "silent",
        build: {
          write: false,
          minify: true,
          lib: { entry: path.join(dir, "entry.js"), formats: ["es"], fileName: "app" },
          rolldownOptions: { output: { minify: true } },
        },
      }),
    catch: (cause) => new BundleFailed({ cause }),
  });

  const results = Array.isArray(output) ? output : [output];
  const code = Array.flatMap(results, (result) =>
    Predicate.hasProperty(result, "output") && Array.isArray(result.output)
      ? Array.filterMap(result.output, (chunk) =>
          Predicate.hasProperty(chunk, "code") && Predicate.isString(chunk.code)
            ? Result.succeed(chunk.code)
            : Result.failVoid,
        )
      : [],
  );
  return Array.join(code, "\n");
});

/** A page that calls one message through the barrel. */
const pageCalling = (name: string, args: string) =>
  `import * as m from "./messages.js";\nexport const run = () => m.${name}(${args});\n`;

/** Bundles each page as its own entry, as a router does: every chunk's name and code. */
const bundlePages = Effect.fn("bundlePages")(function* (
  pages: Record.ReadonlyRecord<string, string>,
) {
  const path = yield* Path.Path;
  const dir = yield* writeTree({ ...(yield* emit(sources)), ...pages });
  const output = yield* Effect.tryPromise({
    try: () =>
      build({
        root: dir,
        configFile: false,
        logLevel: "silent",
        build: {
          write: false,
          minify: false,
          rolldownOptions: {
            input: Array.map(Record.keys(pages), (page) => path.join(dir, page)),
            preserveEntrySignatures: "strict",
          },
        },
      }),
    catch: (cause) => new BundleFailed({ cause }),
  });

  return (yield* Schema.decodeUnknownEffect(Chunks)(output)).output;
});

/** The gzipped size of `code`, in bytes. */
const gzipped = (code: string) =>
  Effect.tryPromise({
    try: () =>
      new Response(new Blob([code]).stream().pipeThrough(new CompressionStream("gzip")))
        .arrayBuffer()
        .then((bytes) => bytes.byteLength),
    catch: (cause) => new BundleFailed({ cause }),
  });

describe("bundles", () => {
  it.layer(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer))((scoped) => {
    scoped.effect("tree-shake unused messages and functions away", () =>
      Effect.gen(function* () {
        const code = yield* bundle(
          { strategy: ["baseLocale"] },
          `import { hello } from "./messages.js";\nexport const run = () => hello({ name: "x" });\n`,
        );
        assert.include(code, "Hallo ");
        Array.forEach(
          [
            "Artikel",
            "Besprechung",
            "Preis",
            "dateFields",
            "currencyDisplay",
            "DateTimeFormat",
            "ListFormat",
            "RelativeTimeFormat",
            "DisplayNames",
            "localeDirection",
          ],
          (unused) => assert.notInclude(code, unused),
        );
        assert.isAtMost(yield* gzipped(code), budgets.oneMessage);
      }),
    );

    scoped.effect("tree-shake localeDirection away when an app doesn't use it", () =>
      Effect.gen(function* () {
        const code = yield* bundle(
          { strategy: ["baseLocale"] },
          `import { getLocale } from "./runtime.js";\nexport const run = () => getLocale();\n`,
        );
        assert.notInclude(code, "localeDirection");
        assert.notInclude(code, "rtl");
      }),
    );

    scoped.effect("add little for regional locales with no text of their own", () =>
      Effect.gen(function* () {
        const entry = `import { hello } from "./messages.js";\nexport const run = () => hello({ name: "x" });\n`;
        const options = { strategy: ["preferredLanguage", "baseLocale"] } as const;
        const without = yield* gzipped(yield* bundle(options, entry));
        const withRegional = yield* gzipped(yield* bundle(options, entry, withRegions));
        assert.isAtMost(withRegional - without, budgets.regions);
      }),
    );

    scoped.effect("keep the runtime within its budget", () =>
      Effect.gen(function* () {
        const runtime = yield* bundle(
          { strategy: ["baseLocale"] },
          `export * from "./runtime.js";\n`,
        );
        assert.isAtMost(yield* gzipped(runtime), budgets.runtime);
        const full = yield* bundle(
          {
            strategy: [
              "url",
              "cookie",
              "header",
              "preferredLanguage",
              "localStorage",
              "globalVariable",
              "custom-x",
              "baseLocale",
            ],
            url: { pathnames: { "/about": { de: "/ueber-uns" } } },
          },
          `import { items } from "./messages.js";\nexport * from "./runtime.js";\nexport const run = () => items({ count: 2 });\n`,
        );
        assert.include(full, "Artikel");
        assert.notInclude(full, "Besprechung");
        assert.isAtMost(yield* gzipped(full), budgets.pluralWithStrategies);
      }),
    );

    scoped.effect("put a message only one page imports in that page's chunk", () =>
      Effect.gen(function* () {
        const chunks = yield* bundlePages({
          "home.js": pageCalling("hello", `{ name: "x" }`),
          "shop.js": pageCalling("items", "{ count: 2 }"),
        });
        const holding = (text: string) =>
          Array.filterMap(chunks, (chunk) =>
            String.includes(text)(chunk.code) ? Result.succeed(chunk.name) : Result.failVoid,
          );
        assert.deepStrictEqual(holding("Hallo "), ["home"]);
        assert.deepStrictEqual(holding("Artikel"), ["shop"]);
      }),
    );

    scoped.effect("ship one locale's text from a per-locale tree, whatever the locale count", () =>
      Effect.gen(function* () {
        const entry = `import { hello, items } from "./messages/de.js";\nexport const run = () => [hello({ name: "x" }), items({ count: 2 })];\n`;
        // Thirty more locales, each with text of its own that the build mustn't ship.
        const others = String.split(
          "fr es it pt nl sv pl ru da nb fi cs sk uk he tr el hu ro bg hr sr sl lt lv et ja ko zh th",
          " ",
        );
        const more = Array.map(sources, (source) => ({
          ...source,
          locales: {
            ...source.locales,
            ...Record.fromEntries(
              Array.map(others, (other) => [
                other,
                (source.locales["de"] ?? "").replaceAll(
                  /Hallo|Artikel|Besprechung|Preis/g,
                  (word) => `${word}-${other}-extra`,
                ),
              ]),
            ),
          },
        }));
        const two = yield* bundle({ strategy: ["baseLocale"], layout: "perLocale" }, entry);
        const many = yield* bundle({ strategy: ["baseLocale"], layout: "perLocale" }, entry, more);
        assert.include(two, "Artikel");
        assert.notInclude(two, "One item");
        assert.notInclude(many, "-extra");
        assert.strictEqual(yield* gzipped(many), yield* gzipped(two));
      }),
    );
  });
});
