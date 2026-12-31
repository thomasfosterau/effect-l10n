import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { assert, describe, it } from "@effect/vitest";
import * as Testing from "@thomasfosterau/effect-l10n/compiler/Testing";
import { parse } from "@thomasfosterau/effect-l10n/messageformat/Parser";
import { expectGoldenTree } from "@thomasfosterau/effect-l10n-testing";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import ts from "typescript";
import { emit, importFrom, load, writeTree } from "./__fixtures__/harness";
import { compare } from "./__fixtures__/reference";
import { CookieOptions, identifierOf, Options } from "./WebTarget";

class LoadFailed extends Schema.TaggedError<LoadFailed, { readonly brand: unique symbol }>()(
  "LoadFailed",
  { locale: Schema.String, cause: Schema.Unknown },
) {}

const platform = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);

const locales = ["en", "fr", "pl", "ar", "cy", "ja"];

const numbers = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15, 20, 21, 22, 23, 25, 100, 101, 102, 1000000,
  0.5, 1.5,
];

const samples: ReadonlyArray<
  readonly [string, (n: number) => Record.ReadonlyRecord<string, unknown>]
> = [
  [
    ".input {$count :integer} .match $count 0 {{none}} one {{one: {$count}}} * {{{$count} items}}",
    (count) => ({ count }),
  ],
  [
    ".input {$count :integer} .match $count 1 {{exactly one}} one {{one-ish {$count}}} few {{a few}} * {{other}}",
    (count) => ({ count }),
  ],
  [
    ".input {$count :number} .input {$n :number select=ordinal} .match $count $n one one {{a}} one * {{b}} * two {{c}} * * {{d}}",
    (count) => ({ count, n: Math.floor(count) + 1 }),
  ],
  [
    ".input {$g :string} .input {$count :integer} .match $g $count male one {{he: one}} male * {{he: {$count}}} female * {{she}} * one {{one}} * * {{other}}",
    (count) => ({ count, g: ["male", "female", "x"][count % 3] ?? "x" }),
  ],
  [
    ".local $c = {$count :integer} .match $c * {{{#b}{$c}{/b} at {$d :date length=long}, {$amount :currency currency=EUR}}}",
    (count) => ({ count, d: "2006-01-02", amount: 3.5 }),
  ],
  [
    "Hello, {$name}! {#i}You have{/i} {$count :integer} {$count :percent}",
    (count) => ({ count, name: "Ana" }),
  ],
  [
    ".local $n = {$count :number minimumFractionDigits=2} .local $m = {$n :offset subtract=1} .match $m one {{{$m} more}} * {{{$m :integer} more}}",
    (count) => ({ count }),
  ],
  [
    "{$names :l10n:list}; {$names :l10n:list type=disjunction style=short}; {$names :l10n:list type=unit style=narrow}; {$count :l10n:list}",
    (count) => ({ count, names: Array.take(["Ana", "Ben", "Cy", "Dee"], count % 5) }),
  ],
  [
    "{$names :l10n:list}; {$names :l10n:list type=disjunction style=short}; {$names :l10n:list type=unit style=narrow}",
    (count) => ({ names: Array.take(["דנה", "Ana", "12", "سارة", "\u200FBen"], count % 6) }),
  ],
  [
    ".local $n = {$count :integer} {{{$count :l10n:relativeTime unit=day}; {$n :l10n:relativeTime unit=week numeric=auto style=short}; {|-1| :l10n:relativeTime unit=$unit numeric=auto}; {$count :l10n:relativeTime}}}",
    (count) => ({ count: count - 3, unit: ["year", "quarter", "hour", "x"][count % 4] }),
  ],
];

const app = [
  {
    id: "greeting",
    description: "The dashboard header",
    locales: {
      en: "Hello, {$name}!",
      de: "Hallo, {$name}!",
      ar: "Hello, {$name}!",
      "en-AU": "G'day, {$name}!",
      "en-GB": "Hello, {$name}!",
    },
  },
  {
    id: "items",
    locales: {
      en: ".input {$count :integer} .match $count 0 {{No items}} one {{One item}} * {{{$count} items}}",
      de: ".input {$count :integer} .match $count 0 {{Keine Artikel}} one {{Ein Artikel}} * {{{$count} Artikel}}",
      ar: ".input {$count :integer} .match $count 0 {{No items}} one {{One item}} * {{{$count} items}}",
      "en-AU":
        ".input {$count :integer} .match $count 0 {{No items}} one {{One item}} * {{{$count} items}}",
      "en-GB":
        ".input {$count :integer} .match $count 0 {{No items}} one {{One item}} * {{{$count} items}}",
    },
  },
  {
    id: "checkout.total",
    locales: {
      en: "{#b}Total:{/b} {$amount :currency currency=EUR} on {$when :date}",
      de: "{#b}Summe:{/b} {$amount :currency currency=EUR} am {$when :date}",
      ar: "{#b}Total:{/b} {$amount :currency currency=EUR} on {$when :date}",
      "en-AU": "{#b}Total:{/b} {$amount :currency currency=EUR} on {$when :date}",
      "en-GB": "{#b}Total:{/b} {$amount :currency currency=EUR} on {$when :date}",
    },
  },
];

describe("WebTarget", () => {
  it("names exports after message IDs", () => {
    assert.strictEqual(identifierOf("greeting"), "greeting");
    assert.strictEqual(identifierOf("checkout.total_price"), "checkout_totalPrice");
    assert.strictEqual(identifierOf("delete"), "delete_");
  });

  it.effect("rejects the url strategy's domain and pattern modes without their settings", () =>
    Effect.gen(function* () {
      const decode = Schema.decodeUnknownExit(Options);
      assert.isTrue(Exit.isFailure(decode({ strategy: ["url"], url: { mode: "domain" } })));
      assert.isTrue(Exit.isFailure(decode({ strategy: ["url"], url: { mode: "pattern" } })));
      const decoded = yield* Schema.decodeEffect(Options)({});
      assert.deepStrictEqual(decoded.strategy, [
        "cookie",
        "globalVariable",
        "preferredLanguage",
        "baseLocale",
      ]);
      assert.strictEqual(decoded.cookie.name, "l10n-locale");
    }),
  );

  it("validates cookie options", () => {
    const decode = Schema.decodeUnknownExit(CookieOptions);
    assert.isTrue(
      Exit.isSuccess(
        decode({
          name: "!#$%&'*+-.^_`|~09AZaz",
          domain: "xn--bcher-kva.example",
          maxAge: 1,
        }),
      ),
    );
    assert.isTrue(Exit.isSuccess(decode({ domain: "localhost" })));
    const invalid: ReadonlyArray<unknown> = [
      { name: "" },
      { name: "bad name" },
      { name: "bad;name" },
      { name: "bad=name" },
      { domain: "" },
      { domain: "bad domain" },
      { domain: ".example.com" },
      { domain: "example.com." },
      { domain: "-example.com" },
      { domain: "example-.com" },
      { domain: "example..com" },
      { domain: `${"a".repeat(64)}.example` },
      { maxAge: 0 },
      { maxAge: -1 },
      { maxAge: 1.5 },
    ];
    Array.forEach(invalid, (options) => assert.isTrue(Exit.isFailure(decode(options))));
  });

  it.layer(Layer.mergeAll(platform, Testing.reference))((scoped) => {
    scoped.effect("formats as the reference does in every locale", () =>
      Effect.gen(function* () {
        const { messages } = yield* load(
          Array.map(samples, ([source], index) => ({
            id: `m${index}`,
            locales: Record.fromEntries(Array.map(locales, (locale) => [locale, source] as const)),
          })),
        );
        const mismatches = yield* Effect.forEach(
          Array.flatMap(samples, ([source, paramsOf], index) =>
            Array.flatMap(locales, (locale) =>
              Array.map(numbers, (count) => ({
                source,
                id: `m${index}`,
                locale,
                params: paramsOf(count),
              })),
            ),
          ),
          ({ source, id, locale, params }) =>
            Effect.gen(function* () {
              const message = yield* parse(source);
              const compiled = yield* Effect.fromOption(Record.get(messages, id));
              const found = yield* compare(message, compiled, locale, params);

              return Option.map(found, (mismatch) => ({ source, locale, params, ...mismatch }));
            }),
          { concurrency: 1 },
        );
        assert.deepStrictEqual(Array.getSomes(mismatches), []);
      }),
    );

    scoped.effect("formats plain parameters as the reference does, whatever their value", () =>
      Effect.gen(function* () {
        // `é` composed in the source, decomposed in the parameters.
        const source = "{#b}Hi{/b} {$x}, {$é}!";
        const { messages } = yield* load([{ id: "plain", locales: { en: source, ar: source } }]);
        const message = yield* parse(source);
        const compiled = yield* Effect.fromOption(Record.get(messages, "plain"));
        const values: ReadonlyArray<unknown> = [
          "Ana",
          3.5,
          -0,
          1_000_000,
          Number.NaN,
          Number.POSITIVE_INFINITY,
          true,
          10n,
          null,
          undefined,
          {},
          [1],
        ];
        const mismatches = yield* Effect.forEach(
          Array.cartesian(["en", "ar"], values),
          ([locale, item]) =>
            Effect.forEach(
              [{ x: item, é: item }, { x: item }, {}],
              (params) =>
                Effect.forEach(
                  ["default", "none"] as const,
                  (bidi) =>
                    Effect.map(compare(message, compiled, locale, params, bidi), (found) =>
                      Option.map(found, (mismatch) => ({
                        locale,
                        x: String(item),
                        bidi,
                        ...mismatch,
                      })),
                    ),
                  { concurrency: 1 },
                ),
              { concurrency: 1 },
            ),
          { concurrency: 1 },
        );
        assert.deepStrictEqual(Array.getSomes(Array.flatten(Array.flatten(mismatches))), []);
      }),
    );

    scoped.effect("isolates placeholders as the target says unless the call says otherwise", () =>
      Effect.gen(function* () {
        const source = "Hi {$name}!";
        const { messages } = yield* load([{ id: "plain", locales: { en: source } }], {
          bidiIsolation: "none",
        });
        const compiled = yield* Effect.fromOption(Record.get(messages, "plain"));
        assert.deepStrictEqual(
          [
            compiled({ name: "Ana" }),
            compiled({ name: "Ana" }, { bidiIsolation: "default" }),
            compiled.parts({ name: "Ana" }).length,
          ],
          ["Hi Ana!", "Hi \u2068Ana\u2069!", 3],
        );
      }),
    );

    scoped.effect("formats text holding the parts mark as the reference does", () =>
      Effect.gen(function* () {
        const source = "a￿b {$n :integer} {#i}￿{/i}";
        const { messages } = yield* load([{ id: "marked", locales: { en: source } }]);
        const message = yield* parse(source);
        const compiled = yield* Effect.fromOption(Record.get(messages, "marked"));
        const found = yield* compare(message, compiled, "en", { n: 3 });
        assert.deepStrictEqual(Option.getOrUndefined(found), undefined);
      }),
    );

    scoped.effect("emits the golden tree for the app fixture", () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const files = yield* emit(app);
        yield* expectGoldenTree(files, path.join(import.meta.dirname, "__golden__", "js"));
        const typescript = yield* emit(app, {
          output: "ts",
          strategy: ["url", "cookie", "header", "localStorage", "custom-session", "baseLocale"],
          url: { pathnames: { "/about": { de: "/ueber-uns" } } },
        });
        yield* expectGoldenTree(typescript, path.join(import.meta.dirname, "__golden__", "ts"));
        const split = yield* emit(app, { layout: "split" });
        yield* expectGoldenTree(split, path.join(import.meta.dirname, "__golden__", "split"));
        const perLocale = yield* emit(app, { layout: "perLocale" });
        yield* expectGoldenTree(
          perLocale,
          path.join(import.meta.dirname, "__golden__", "perLocale"),
        );
      }),
    );

    scoped.effect("formats a per-locale tree in its locale alone", () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const { messages } = yield* load(app);
        const dir = yield* writeTree(yield* emit(app, { layout: "perLocale", output: "ts" }));
        const calls = [
          ["greeting", { name: "Ana" }],
          ["items", { count: 0 }],
          ["items", { count: 5 }],
          ["checkout_total", { amount: 12.5, when: "2026-11-25" }],
        ] as const;
        yield* Effect.forEach(
          ["en", "de", "ar"],
          (locale) =>
            Effect.gen(function* () {
              const tree = yield* importFrom<typeof messages>(
                path.join(dir, "messages", `${locale}.ts`),
              );
              Array.forEach(calls, ([id, params]) => {
                assert.strictEqual(tree[id]?.(params), messages[id]?.(params, { locale }));
                assert.deepStrictEqual(
                  tree[id]?.parts(params, { locale, bidiIsolation: "none" }),
                  messages[id]?.parts(params, { locale, bidiIsolation: "none" }),
                );
              });
            }),
          { concurrency: 1 },
        );
        const de = yield* importFrom<typeof messages>(path.join(dir, "messages", "de.ts"));
        assert.throws(() => de["greeting"]?.({ name: "Ana" }, { locale: "en" }));
      }),
    );

    scoped.effect("loads a split message's locales with loadLocale", () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const { messages } = yield* load(app);
        const dir = yield* writeTree(yield* emit(app, { layout: "split", output: "ts" }));
        const split = yield* importFrom<typeof messages>(path.join(dir, "messages.ts"));
        const runtime = yield* importFrom<{ readonly loadLocale: (l: string) => Promise<void> }>(
          path.join(dir, "runtime.js"),
        );
        const calls = [
          ["greeting", { name: "Ana" }],
          ["items", { count: 1 }],
          ["items", { count: 5 }],
          ["checkout_total", { amount: 12.5, when: "2026-11-25" }],
        ] as const;
        assert.throws(() => split["greeting"]?.({ name: "Ana" }, { locale: "de" }));
        const loadLocale = (locale: string) =>
          Effect.tryPromise({
            try: () => runtime.loadLocale(locale),
            catch: (cause) => new LoadFailed({ locale, cause }),
          });
        yield* Effect.all([loadLocale("de"), loadLocale("de"), loadLocale("xx")], {
          concurrency: "unbounded",
        });
        Array.forEach(calls, ([id, params]) => {
          assert.strictEqual(
            split[id]?.(params, { locale: "de" }),
            messages[id]?.(params, { locale: "de" }),
          );
          assert.deepStrictEqual(
            split[id]?.parts(params, { locale: "de" }),
            messages[id]?.parts(params, { locale: "de" }),
          );
        });
        assert.throws(() => split["greeting"]?.({ name: "Ana" }, { locale: "ar" }));
      }),
    );

    scoped.effect("formats the same from TypeScript output", () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const { messages } = yield* load(app);
        const dir = yield* writeTree(yield* emit(app, { output: "ts" }));
        const typed = yield* importFrom<typeof messages>(path.join(dir, "messages.ts"));
        const params = { amount: 12.5, when: "2026-11-25" };
        assert.strictEqual(
          typed["checkout_total"]?.(params, { locale: "de" }),
          messages["checkout_total"]?.(params, { locale: "de" }),
        );
        assert.strictEqual(
          messages["greeting"]?.({ name: "Ana" }, { locale: "en" }),
          "Hello, ⁨Ana⁩!",
        );
      }),
    );

    scoped.effect(
      "types calls exactly, in .d.ts and .ts output",
      () =>
        Effect.gen(function* () {
          const path = yield* Path.Path;
          const check = Effect.fn("check")(function* (
            options: typeof Options.Encoded,
            messagesModule = "./messages.js",
          ) {
            const dir = yield* writeTree({
              ...(yield* emit(app, options)),
              "use.ts": `import { checkout_total, greeting, items } from "${messagesModule}";
import { setLocale } from "./runtime.js";
greeting({ name: "Ana" });
items({ count: 2 }, { locale: "de" });
checkout_total.parts({ amount: { value: 1, currency: "EUR" }, when: new Date() });
// @ts-expect-error a missing parameter
greeting({});
// @ts-expect-error a parameter of the wrong type
items({ count: "2" });
// @ts-expect-error a locale the project doesn't have
setLocale("fr");
const names = checkout_total
  .parts({ amount: 1, when: 0 })
  .flatMap((p) => (p.type === "markup" ? [p.name] : []));
const exact: Array<"b"> = names;
// @ts-expect-error markup the message doesn't have
const other: Array<"i"> = names;
export { exact, other };
`,
            });

            const program = ts.createProgram([path.join(dir, "use.ts")], {
              strict: true,
              noEmit: true,
              target: ts.ScriptTarget.ES2022,
              module: ts.ModuleKind.ESNext,
              moduleResolution: ts.ModuleResolutionKind.Bundler,
              allowImportingTsExtensions: true,
              lib: ["lib.es2022.d.ts", "lib.dom.d.ts"],
              types: [],
            });
            return Array.map(ts.getPreEmitDiagnostics(program), (preEmitDiagnostic) =>
              ts.flattenDiagnosticMessageText(preEmitDiagnostic.messageText, "\n"),
            );
          });
          assert.deepStrictEqual(yield* check({}), []);
          assert.deepStrictEqual(yield* check({ output: "ts" }), []);
          assert.deepStrictEqual(yield* check({ layout: "split" }), []);
          assert.deepStrictEqual(yield* check({ layout: "split", output: "ts" }), []);
          assert.deepStrictEqual(yield* check({ layout: "perLocale" }, "./messages/de.js"), []);
          assert.deepStrictEqual(
            yield* check({ layout: "perLocale", output: "ts" }, "./messages/de.js"),
            [],
          );
        }),
      // Six TypeScript programs: about 6 seconds on a CI runner, past the default timeout.
      30_000,
    );
  });
});
