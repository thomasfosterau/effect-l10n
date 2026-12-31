// The benchmark's app, written for effect-l10n's three layouts, Paraglide JS
// and formatjs: the same twenty messages in each library's own syntax,
// bundled the way each recommends, and imported for format throughput.
import { parse } from "@formatjs/icu-messageformat-parser";
import { compileCatalog } from "@inlang/paraglide-js";
import * as Array from "effect/Array";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { chromium, type Page } from "playwright";
import { build } from "vite-plus";
import type { Source } from "@thomasfosterau/effect-l10n/compiler/Testing";
import { emit, importFrom } from "../src/__fixtures__/harness";
import { quote } from "../src/internal/codegen";

const json = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

class BenchFailed extends Schema.TaggedError<BenchFailed, { readonly brand: unique symbol }>()(
  "BenchFailed",
  { step: Schema.String, cause: Schema.Unknown },
) {}

const attempt = <A>(step: string, transform: () => Promise<A>) =>
  Effect.tryPromise({ try: transform, catch: (cause) => new BenchFailed({ step, cause }) });

/** Forty locales across the plural rule families; a benchmark takes the first 2, 10 or 40. */
export const allLocales: ReadonlyArray<string> = [
  "en",
  "de",
  "fr",
  "es",
  "it",
  "pt",
  "nl",
  "sv",
  "pl",
  "ru",
  "da",
  "nb",
  "fi",
  "cs",
  "sk",
  "uk",
  "ar",
  "he",
  "tr",
  "el",
  "hu",
  "ro",
  "bg",
  "hr",
  "sr",
  "sl",
  "lt",
  "lv",
  "et",
  "ja",
  "ko",
  "zh",
  "th",
  "vi",
  "id",
  "ms",
  "hi",
  "bn",
  "cy",
  "ga",
];

/** The locale every app runs in: not the base locale, so a split layout has to load it. */
const locale = "de";

/** Each kind of message the app uses, five times over. */
const copies = Array.range(0, 4);

/** Every message's ID and the parameters the app calls it with. */
const calls: ReadonlyArray<readonly [string, Record.ReadonlyRecord<string, unknown>]> =
  Array.flatMap(copies, (copy) => [
    [`greeting${copy}`, { name: "Ana" }],
    [`items${copy}`, { count: 3 }],
    // 2026-12-02, as milliseconds since the epoch.
    [`when${copy}`, { when: 1_796_169_600_000 }],
    [`price${copy}`, { amount: 12.5 }],
  ]);

const forLocales = (locales: ReadonlyArray<string>, transform: (locale: string) => string) =>
  Record.fromEntries(Array.map(locales, (line) => [line, transform(line)] as const));

/**
 * How long each message's text is: `short` for interface labels, `long`
 * for paragraphs of copy.
 */
export type Length = "short" | "long";

const wordsPerText: Record.ReadonlyRecord<Length, number> = { short: 3, long: 60 };

/** A seeded generator of numbers in [0, 1), so every run writes the same catalog. */
const random = (seed: string) => {
  let state = Array.reduce(String.split(seed, ""), 2166136261, (h, part) =>
    Math.imul(h ^ part.charCodeAt(0), 16777619),
  );
  return () => {
    state = Math.imul(state ^ (state >>> 15), 2246822507) + 0x9e3779b9;
    return ((state >>> 0) % 1_000_000) / 1_000_000;
  };
};

const syllables = String.split("ka la mi no re su ta ve zo ri pe du an el or is un et ha gu", " ");

/**
 * Translated text: words from a vocabulary of the locale's own, so locales
 * compress against each other no better than real translations do.
 */
const say = (length: Length, line: string, key: string): string => {
  const vocabulary = random(line);
  const words = Array.makeBy(400, () =>
    Array.join(
      Array.makeBy(
        1 + Math.floor(vocabulary() * 3),
        () => syllables[Math.floor(vocabulary() * syllables.length)] ?? "",
      ),
      "",
    ),
  );
  const pick = random(`${line}:${key}`);
  return Array.join(
    Array.makeBy(wordsPerText[length], () => words[Math.floor(pick() * words.length)] ?? ""),
    " ",
  );
};

/** The messages in MessageFormat 2, for effect-l10n. */
const mf2 = (length: Length, locales: ReadonlyArray<string>): ReadonlyArray<Source> =>
  Array.flatMap(copies, (copy) => [
    {
      id: `greeting${copy}`,
      locales: forLocales(locales, (line) => `${say(length, line, `greeting${copy}`)} {$name}!`),
    },
    {
      id: `items${copy}`,
      locales: forLocales(
        locales,
        (line) =>
          `.input {$count :integer} .match $count one {{${say(length, line, `items${copy}.one`)}}} * {{{$count} ${say(length, line, `items${copy}`)}}}`,
      ),
    },
    {
      id: `when${copy}`,
      locales: forLocales(
        locales,
        (line) => `${say(length, line, `when${copy}`)} {$when :date length=long}`,
      ),
    },
    {
      id: `price${copy}`,
      locales: forLocales(
        locales,
        (line) => `${say(length, line, `price${copy}`)} {$amount :currency currency=EUR}`,
      ),
    },
  ]);

/** The messages in ICU MessageFormat, for formatjs. */
const icu = (length: Length, line: string): Record.ReadonlyRecord<string, string> =>
  Record.fromEntries(
    Array.flatMap(copies, (copy) => [
      [`greeting${copy}`, `${say(length, line, `greeting${copy}`)} {name}!`] as const,
      [
        `items${copy}`,
        `{count, plural, one {${say(length, line, `items${copy}.one`)}} other {# ${say(length, line, `items${copy}`)}}}`,
      ] as const,
      [`when${copy}`, `${say(length, line, `when${copy}`)} {when, date, long}`] as const,
      [
        `price${copy}`,
        `${say(length, line, `price${copy}`)} {amount, number, ::currency/EUR}`,
      ] as const,
    ]),
  );

type Catalog = Parameters<typeof compileCatalog>[0]["catalog"];
type Bundle = Catalog["bundles"][number];
type Variant = Bundle["messages"][number]["variants"][number];

type Element = Variant["pattern"][number];
type Expression = Extract<Element, { type: "expression" }>;

const text = (value: string): Element => ({ type: "text", value });
const variable = (name: string): Expression => ({
  type: "expression",
  arg: { type: "variable-reference", name },
});
const call = (
  name: string,
  fn: string,
  options: Record.ReadonlyRecord<string, string> = {},
): Expression => ({
  type: "expression",
  arg: { type: "variable-reference", name },
  annotation: {
    type: "function-reference",
    name: fn,
    options: Array.map(Record.toEntries(options), ([node, value]) => ({
      name: node,
      value: { type: "literal", value },
    })),
  },
});
const input = (name: string): Bundle["declarations"][number] => ({ type: "input-variable", name });

/** The messages as inlang bundles, for Paraglide JS. */
const bundles = (length: Length, locales: ReadonlyArray<string>): ReadonlyArray<Bundle> => {
  const bundle = (
    id: string,
    declarations: Bundle["declarations"],
    selectors: ReadonlyArray<string>,
    variants: (l: string) => ReadonlyArray<Pick<Variant, "matches" | "pattern">>,
  ): Bundle => ({
    id,
    declarations,
    messages: Array.map(locales, (line) => ({
      id: `${id}-${line}`,
      bundle_id: id,
      locale: line,
      selectors: Array.map(selectors, (name) => ({ type: "variable-reference", name })),
      variants: Array.map(variants(line), (variant, index) => ({
        id: `${id}-${line}-${index}`,
        message_id: `${id}-${line}`,
        ...variant,
      })),
    })),
  });
  return Array.flatMap(copies, (copy) => [
    bundle(`greeting${copy}`, [input("name")], [], (line) => [
      {
        matches: [],
        pattern: [text(`${say(length, line, `greeting${copy}`)} `), variable("name"), text("!")],
      },
    ]),
    bundle(
      `items${copy}`,
      [
        input("count"),
        { type: "local-variable", name: "countPlural", value: call("count", "plural") },
      ],
      ["countPlural"],
      (line) => [
        {
          matches: [{ type: "literal-match", key: "countPlural", value: "one" }],
          pattern: [text(say(length, line, `items${copy}.one`))],
        },
        {
          matches: [{ type: "catchall-match", key: "countPlural" }],
          pattern: [call("count", "number"), text(` ${say(length, line, `items${copy}`)}`)],
        },
      ],
    ),
    bundle(`when${copy}`, [input("when")], [], (line) => [
      {
        matches: [],
        pattern: [
          text(`${say(length, line, `when${copy}`)} `),
          call("when", "datetime", { dateStyle: "long" }),
        ],
      },
    ]),
    bundle(`price${copy}`, [input("amount")], [], (line) => [
      {
        matches: [],
        pattern: [
          text(`${say(length, line, `price${copy}`)} `),
          call("amount", "number", { style: "currency", currency: "EUR" }),
        ],
      },
    ]),
  ]);
};

/** A library's output for some locales, and the app that uses it. */
export interface App {
  readonly files: Record.ReadonlyRecord<string, string>;
  /**
   * `entry.js`: exports `setup`, which makes {@link locale} current and
   * resolves to a function that formats every message.
   */
  readonly entry: string;
  /** The locale whose lazily loaded messages a module holds, if any. */
  readonly localeOf: (moduleId: string) => Option.Option<string>;
  /** Module aliases, for a library whose recommended setup has them. */
  readonly alias?: ReadonlyArray<{ readonly find: RegExp; readonly replacement: string }>;
}

const args = (params: Record.ReadonlyRecord<string, unknown>) =>
  `{ ${Array.join(
    Array.map(Record.toEntries(params), ([key, value]) => `${key}: ${json(value)}`),
    ", ",
  )} }`;

const callList = (transform: (id: string, params: string) => string) =>
  `[\n${Array.join(
    Array.map(calls, ([id, params]) => `    ${transform(id, args(params))},`),
    "\n",
  )}\n  ]`;

/**
 * Where an app looks for its locale: `global` only in a variable, as a
 * framework that keeps it in state does, or each library's `default`
 * strategies, which read the cookie first.
 */
export type Strategies = "global" | "default";

/** effect-l10n's web target in a layout. */
const effectL10n = Effect.fn("effectL10n")(function* (
  layout: "inline" | "split" | "perLocale",
  length: Length,
  locales: ReadonlyArray<string>,
  strategies: Strategies,
) {
  const files = yield* emit(mf2(length, locales), {
    strategy:
      strategies === "global"
        ? ["globalVariable", "baseLocale"]
        : ["cookie", "globalVariable", "preferredLanguage", "baseLocale"],
    layout,
  });

  const load = layout === "split" ? `\n  await loadLocale(${quote(locale)});` : "";
  // A per-locale build imports its locale's tree, as a bundler alias would resolve it.
  const messages = layout === "perLocale" ? `./messages/${locale}.js` : "./messages.js";
  return {
    files,
    entry: `import * as m from ${quote(messages)};
import { ${layout === "split" ? "loadLocale, " : ""}setLocale } from "./runtime.js";

export const setup = async () => {${load}
  setLocale(${quote(locale)}, { reload: false });
  return () => ${callList((id, params) => `m.${id}(${params})`)};
};
`,
    localeOf: (id: string) =>
      Option.fromNullishOr(/[\\/]messages[\\/]([^\\/]+)[\\/][^\\/]+$/.exec(id)?.[1]),
  } satisfies App;
});

/** Paraglide JS, compiled for production with its default message modules. */
const paraglide = Effect.fn("paraglide")(function* (
  length: Length,
  locales: ReadonlyArray<string>,
  strategies: Strategies,
) {
  const files = yield* attempt("paraglide", () =>
    compileCatalog({
      catalog: {
        settings: { baseLocale: "en", locales: [...locales], modules: [] },
        bundles: [...bundles(length, locales)],
      },
      compilerOptions: {
        strategy:
          strategies === "global"
            ? ["globalVariable", "baseLocale"]
            : ["cookie", "globalVariable", "baseLocale"],
        isServer: "false",
        isDevelopment: "false",
        emitGitIgnore: false,
        emitReadme: false,
        emitPrettierIgnore: false,
      },
    }),
  );

  return {
    files,
    entry: `import { m } from "./messages.js";
import { setLocale } from "./runtime.js";

export const setup = async () => {
  setLocale(${quote(locale)}, { reload: false });
  return () => ${callList((id, params) => `m.${id}(${params})`)};
};
`,
    localeOf: () => Option.none(),
  } satisfies App;
});

/**
 * formatjs as its docs recommend: messages precompiled to ASTs, one JSON
 * catalog per locale loaded on demand, and the parser aliased away.
 */
const formatjs = (length: Length, locales: ReadonlyArray<string>): App => ({
  files: Record.fromEntries(
    Array.map(
      locales,
      (line) =>
        [`${line}.json`, json(Record.map(icu(length, line), (message) => parse(message)))] as const,
    ),
  ),
  entry: `import { createIntl, createIntlCache } from "@formatjs/intl";

const catalogs = { ${Array.join(
    Array.map(
      locales,
      (line) => `${quote(line)}: () => import("./${line}.json", { with: { type: "json" } })`,
    ),
    ", ",
  )} };
const cache = createIntlCache();

export const setup = async () => {
  const messages = (await catalogs[${quote(locale)}]()).default;
  const intl = createIntl({ locale: ${quote(locale)}, messages }, cache);
  return () => ${callList((id, params) => `intl.formatMessage({ id: ${quote(id)} }, ${params})`)};
};
`,
  localeOf: (id: string) => Option.fromNullishOr(/[\\/]([^\\/]+)\.json$/.exec(id)?.[1]),
  alias: [
    {
      find: /^@formatjs\/icu-messageformat-parser$/,
      replacement: "@formatjs/icu-messageformat-parser/no-parser.js",
    },
  ],
});

/** Each library the benchmark compares, by the name its results carry. */
export const libraries = {
  "effect-l10n (inline)": (
    length: Length,
    locales: ReadonlyArray<string>,
    strategies: Strategies = "global",
  ) => effectL10n("inline", length, locales, strategies),
  "effect-l10n (split)": (
    length: Length,
    locales: ReadonlyArray<string>,
    strategies: Strategies = "global",
  ) => effectL10n("split", length, locales, strategies),
  "effect-l10n (per-locale)": (
    length: Length,
    locales: ReadonlyArray<string>,
    strategies: Strategies = "global",
  ) => effectL10n("perLocale", length, locales, strategies),
  "Paraglide JS": (
    length: Length,
    locales: ReadonlyArray<string>,
    strategies: Strategies = "global",
  ) => paraglide(length, locales, strategies),
  // formatjs has no strategies: an app passes the locale in.
  formatjs: (length: Length, locales: ReadonlyArray<string>, _strategies?: Strategies) =>
    Effect.succeed(formatjs(length, locales)),
};

/** Writes an app under `node_modules/.bench`, where bundlers and Node resolve its imports. */
const write = Effect.fn("write")(function* (app: App) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const parent = path.join(import.meta.dirname, "..", "node_modules", ".bench");
  yield* fs.makeDirectory(parent, { recursive: true });
  const dir = yield* fs.makeTempDirectoryScoped({ directory: parent });
  yield* Effect.forEach(
    Record.toEntries({
      ...app.files,
      "entry.js": app.entry,
      "package.json": `{ "type": "module" }`,
    }),
    ([file, contents]) =>
      fs
        .makeDirectory(path.dirname(path.join(dir, file)), { recursive: true })
        .pipe(Effect.andThen(fs.writeFileString(path.join(dir, file), contents))),
    { concurrency: 1, discard: true },
  );

  return dir;
});

interface Chunk {
  readonly fileName: string;
  readonly code: string;
  readonly isEntry: boolean;
  readonly imports: ReadonlyArray<string>;
  readonly moduleIds: ReadonlyArray<string>;
}

const Chunk = Schema.Struct({
  type: Schema.Literal("chunk"),
  fileName: Schema.String,
  code: Schema.String,
  isEntry: Schema.Boolean,
  imports: Schema.Array(Schema.String),
  moduleIds: Schema.Array(Schema.String),
});

const isChunk = Schema.is(Chunk);

const gzipped = (code: string) =>
  attempt("gzip", () =>
    new Response(new Blob([code]).stream().pipeThrough(new CompressionStream("gzip")))
      .arrayBuffer()
      .then((bytes) => bytes.byteLength),
  );

/** What a visitor in {@link locale} downloads: gzipped bytes and requests. */
interface Size {
  readonly bytes: number;
  readonly requests: number;
}

/** Bundles and minifies the app into its chunks. */
const bundle = Effect.fn("bundle")(function* (app: App) {
  const path = yield* Path.Path;
  const dir = yield* write(app);
  const output = yield* attempt("bundle", () =>
    build({
      root: dir,
      configFile: false,
      logLevel: "silent",
      resolve: { alias: [...(app.alias ?? [])] },
      build: {
        write: false,
        minify: true,
        lib: { entry: path.join(dir, "entry.js"), formats: ["es"], fileName: "app" },
      },
    }),
  );

  const chunks: ReadonlyArray<Chunk> = Array.flatMap(
    Array.isArray(output) ? output : [output],
    (result) =>
      Predicate.hasProperty(result, "output") && Array.isArray(result.output)
        ? Array.filterMap(result.output, (current) =>
            isChunk(current) ? Result.succeed(current) : Result.failVoid,
          )
        : [],
  );
  return chunks;
});

/** Bundles and minifies the app; the chunks a visitor in {@link locale} loads. */
export const size = Effect.fn("size")(function* (app: App) {
  const chunks = yield* bundle(app);
  const byName = Record.fromEntries(Array.map(chunks, (chunk) => [chunk.fileName, chunk] as const));
  const closure = (
    names: ReadonlyArray<string>,
    seen: ReadonlyArray<string> = [],
  ): ReadonlyArray<string> =>
    Array.reduce(names, seen, (acc, name) =>
      Array.contains(acc, name) ? acc : closure(byName[name]?.imports ?? [], [...acc, name]),
    );
  const loaded = closure(
    Array.map(
      Array.filter(
        chunks,
        (chunk) =>
          chunk.isEntry ||
          Array.some(chunk.moduleIds, (id) =>
            Option.exists(app.localeOf(id), (line) => line === locale),
          ),
      ),
      (chunk) => chunk.fileName,
    ),
  );
  const sizes = yield* Effect.forEach(loaded, (name) => gzipped(byName[name]?.code ?? ""), {
    concurrency: "unbounded",
  });

  return {
    bytes: Array.reduce(sizes, 0, (total, second) => total + second),
    requests: loaded.length,
  } satisfies Size;
});

/** Writes the app and imports its entry, ready to format in Node. */
export const load = Effect.fn("load")(function* (app: App) {
  const path = yield* Path.Path;
  const dir = yield* write(app);
  const entry = yield* importFrom<{
    readonly setup: () => Promise<() => ReadonlyArray<string>>;
  }>(path.join(dir, "entry.js"));
  return yield* attempt("setup", entry.setup);
});

const origin = "https://bench.test";

// Formats every message for a round of `ms` milliseconds, after a warm-up
// round, and returns the median of five rounds' iterations a second. A
// string, so the test runner's module transform leaves it alone.
const timing = (url: string) => `(async () => {
  const { setup } = await import(${json(url)});
  const format = await setup();
  const round = (ms) => {
    const start = performance.now();
    let n = 0;
    while (performance.now() - start < ms) {
      format();
      n++;
    }
    return (n * 1000) / (performance.now() - start);
  };
  round(500);
  const rounds = [round(1000), round(1000), round(1000), round(1000), round(1000)];
  return rounds.sort((a, b) => a - b)[2];
})()`;

/** Serves the app's chunks from {@link origin} and times it on a fresh page. */
const inPage = (page: Page, chunks: ReadonlyArray<Chunk>) =>
  Effect.gen(function* () {
    const byPath: Record.ReadonlyRecord<string, string> = Record.fromEntries(
      Array.map(chunks, (chunk) => [`/${chunk.fileName}`, chunk.code] as const),
    );
    const entry = Option.getOrElse(
      Option.map(
        Array.findFirst(chunks, (chunk) => chunk.isEntry),
        (chunk) => chunk.fileName,
      ),
      () => "app.js",
    );
    yield* attempt("route", () =>
      page.route(`${origin}/**`, (route) => {
        const { pathname } = new URL(route.request().url());
        return route.fulfill(
          pathname === "/"
            ? { contentType: "text/html", body: "<!doctype html>" }
            : {
                contentType: "text/javascript",
                body: Option.getOrElse(Record.get(byPath, pathname), () => ""),
              },
        );
      }),
    );
    yield* attempt("goto", () => page.goto(`${origin}/`));
    const result: unknown = yield* attempt("format", () =>
      page.evaluate(timing(`${origin}/${entry}`)),
    );

    return Predicate.isNumber(result) ? result : Number.NaN;
  });

/**
 * Format throughput in headless Chromium, per app: the median of five
 * one-second rounds, in iterations a second. `CHROMIUM_PATH` names a
 * Chromium to use instead of the one Playwright installs.
 */
export const browserThroughput = Effect.fn("browserThroughput")(function* (
  apps: ReadonlyArray<App>,
) {
  const executablePath = yield* Config.option(Config.String("CHROMIUM_PATH"));
  const browser = yield* Effect.acquireRelease(
    attempt("launch", () =>
      chromium.launch(
        Option.match(executablePath, {
          onNone: () => ({}),
          onSome: (path) => ({ executablePath: path }),
        }),
      ),
    ),
    (other) => attempt("close", () => other.close()).pipe(Effect.ignore),
  );
  return yield* Effect.forEach(
    apps,
    (app) =>
      Effect.gen(function* () {
        const chunks = yield* bundle(app);
        const page = yield* Effect.acquireRelease(
          attempt("page", () => browser.newPage()),
          (part) => attempt("close", () => part.close()).pipe(Effect.ignore),
        );
        return yield* inPage(page, chunks);
      }).pipe(Effect.scoped),
    { concurrency: 1 },
  );
});
