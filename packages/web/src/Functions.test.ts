import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { assert, describe, it } from "@effect/vitest";
import { parse } from "@thomasfosterau/effect-l10n/messageformat/Parser";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import ts from "typescript";
import { referenceFunctions, webFunctions } from "./__fixtures__/functions";
import { emit, importFrom, load, writeTree } from "./__fixtures__/harness";
import { compare, referenceWith } from "./__fixtures__/reference";
import { Options, targetFor } from "./WebTarget";

interface Case {
  readonly src: string;
  readonly locale?: string;
  readonly params: ReadonlyArray<Record.ReadonlyRecord<string, unknown>>;
}

const cases: ReadonlyArray<Case> = [
  {
    src: "They are {$g :x:gender}.",
    params: [{ g: "feminine" }, { g: "other" }, { g: 3 }, {}],
  },
  {
    src: ".input {$g :x:gender} .match $g masculine {{he}} feminine {{she}} * {{they}}",
    params: [{ g: "masculine" }, { g: "feminine" }, { g: "neuter" }, { g: "x" }, {}],
  },
  {
    src: "{$w :x:shout} / {$w :x:shout times=3} / {$w :x:shout times=$n}",
    params: [{ w: "hi", n: 2 }, { w: "hi", n: "2" }, { w: "hi", n: 12 }, { w: 4.5 }, { w: {} }],
  },
  {
    src: ".local $s = {$w :x:shout times=2} {{{$s} then {$s :x:shout}}}",
    params: [{ w: "hey" }, {}],
  },
  {
    src: "{$w :x:shout fails=format} {$w :x:shout fails=$f} {:x:shout}",
    params: [{ w: "ok", f: "format" }],
  },
  {
    src: ".input {$w :x:shout} .match $w HI {{matched}} * {{otherwise}}",
    params: [{ w: "hi" }],
  },
  { src: "{$w :x:shout}", locale: "tr", params: [{ w: "istanbul" }] },
  { src: "{$w :x:shout} {$n :number}", locale: "ar", params: [{ w: "hi", n: 12 }] },
];

const options = { functions: webFunctions };

/** Whether the web target for some options formats `:x:shout` natively. */
const formats = (value: typeof Options.Encoded) => {
  const functions = targetFor(value).capabilities.functions;
  return functions === "all" || Array.contains(functions, "x:shout");
};

describe("custom functions", () => {
  it("lets lowering format the project's own functions natively", () => {
    assert.isTrue(formats(options));
    assert.isFalse(formats({}));
  });

  it.layer(
    Layer.mergeAll(NodeFileSystem.layer, NodePath.layer, referenceWith(...referenceFunctions)),
  )((scoped) => {
    scoped.effect("format and select as the reference implementations do", () =>
      Effect.gen(function* () {
        const { messages } = yield* load(
          Array.map(cases, (current, index) => ({
            id: `m${index}`,
            locales: { [current.locale ?? "en"]: current.src },
          })),
          options,
        );
        const mismatches = yield* Effect.forEach(
          cases,
          (current, index) =>
            Effect.gen(function* () {
              const message = yield* parse(current.src);
              const compiled = yield* Effect.fromOption(Record.get(messages, `m${index}`));
              const found = yield* Effect.forEach(
                Array.cartesian(current.params, ["default", "none"] as const),
                ([params, bidi]) =>
                  compare(message, compiled, current.locale ?? "en", params, bidi),
                { concurrency: 1 },
              );

              return Array.map(Array.getSomes(found), (some) => ({ src: current.src, ...some }));
            }),
          { concurrency: 1 },
        );
        assert.deepStrictEqual(Array.flatten(mismatches), []);
        const none = { bidiIsolation: "none" } as const;
        const at = (index: number) => Record.get(messages, `m${index}`).pipe(Effect.fromOption);
        assert.strictEqual((yield* at(1))({ g: "feminine" }, none), "she");
        assert.strictEqual((yield* at(2))({ w: "hi", n: 2 }, none), "HI / HI HI HI / HI HI");
        assert.strictEqual((yield* at(3))({ w: "hey" }, none), "HEY HEY then HEY HEY HEY HEY");
        assert.strictEqual(
          (yield* at(6))({ w: "istanbul" }, { ...none, locale: "tr" }),
          "İSTANBUL",
        );
      }),
    );

    scoped.effect("fall back without an implementation", () =>
      Effect.gen(function* () {
        const { messages } = yield* load([{ id: "m", locales: { en: "{$w :x:shout}!" } }]);
        const compiled = yield* Effect.fromOption(Record.get(messages, "m"));
        assert.strictEqual(compiled({ w: "hi" }, { bidiIsolation: "none" }), "{$w}!");
      }),
    );

    scoped.effect("replace a default function of the same name", () =>
      Effect.gen(function* () {
        const { messages } = yield* load([{ id: "m", locales: { en: "{$w :string}" } }], {
          functions: {
            string:
              "{ resolve: () => ({ type: 'string', value: 'x', format: () => ({ type: 'string', value: 'replaced' }) }) }",
          },
        });
        const compiled = yield* Effect.fromOption(Record.get(messages, "m"));
        assert.strictEqual(compiled({ w: "hi" }, { bidiIsolation: "none" }), "replaced");
      }),
    );

    scoped.effect("type-check in TypeScript output", () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const dir = yield* writeTree(
          yield* emit([{ id: "m", locales: { en: "{$w :x:shout}" } }], {
            ...options,
            output: "ts",
          }),
        );
        const program = ts.createProgram([path.join(dir, "messages.ts")], {
          strict: true,
          noEmit: true,
          module: ts.ModuleKind.NodeNext,
          moduleResolution: ts.ModuleResolutionKind.NodeNext,
          target: ts.ScriptTarget.ES2022,
          skipLibCheck: true,
        });
        assert.deepStrictEqual(
          Array.map(ts.getPreEmitDiagnostics(program), (preEmitDiagnostic) =>
            ts.flattenDiagnosticMessageText(preEmitDiagnostic.messageText, "\n"),
          ),
          [],
        );
        const internal = yield* importFrom<Record.ReadonlyRecord<string, unknown>>(
          path.join(dir, "internal.js"),
        );
        assert.isDefined(internal["$fn_x_3a_shout"]);
      }),
    );
  });

  it.layer(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer))((scoped) => {
    scoped.effect(
      "give parts of types the declarations list",
      () =>
        Effect.gen(function* () {
          const path = yield* Path.Path;
          const dir = yield* writeTree({
            ...(yield* emit(
              [{ id: "m", locales: { en: "{$names :l10n:list} {$w :shout} {#b}!{/b}" } }],
              { functions: { ...webFunctions, shout: webFunctions["x:shout"] } },
            )),
            "use.ts": `import type { Part } from "./runtime.js";
export const show = (part: Part<"b">): string => {
  switch (part.type) {
    case "text":
    case "bidiIsolation":
    case "string":
    case "number":
    case "datetime":
    case "l10n:list":
    case "l10n:relativeTime":
    case "x:gender":
    case "x:shout":
    case "shout":
      return part.value;
    case "markup":
      return part.name;
    case "fallback":
      return part.source;
  }
};
// @ts-expect-error a type no function here gives
export const other = (part: Part): boolean => part.type === "x:other";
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
          assert.deepStrictEqual(
            Array.map(ts.getPreEmitDiagnostics(program), (preEmitDiagnostic) =>
              ts.flattenDiagnosticMessageText(preEmitDiagnostic.messageText, "\n"),
            ),
            [],
          );
        }),
      30_000,
    );
  });

  it("decode only a string of source per function", () => {
    assert.isTrue(
      Exit.isFailure(Schema.decodeUnknownExit(Options)({ functions: { "x:f": () => 1 } })),
    );
  });
});

const spaced = (text: string) => text.replaceAll(" ", " ").replaceAll(" ", " ");

describe("default function regressions", () => {
  it.layer(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer))((scoped) => {
    scoped.effect("selects percent using the formatted digits", () =>
      Effect.gen(function* () {
        const { messages } = yield* load([
          {
            id: "percent",
            locales: { ru: ".input {$n :percent} .match $n one {{one}} * {{other}}" },
          },
        ]);
        const message = yield* Effect.fromOption(Record.get(messages, "percent"));
        assert.strictEqual(message({ n: 0.0149 }, { locale: "ru", bidiIsolation: "none" }), "one");
      }),
    );

    scoped.effect("formats an offset literal in its input zone", () =>
      Effect.gen(function* () {
        const { messages } = yield* load([
          { id: "time", locales: { en: "{|2006-01-02T15:04:06+10:00| :time timeZone=input}" } },
        ]);
        const message = yield* Effect.fromOption(Record.get(messages, "time"));
        assert.strictEqual(spaced(message({}, { locale: "en", bidiIsolation: "none" })), "3:04 PM");
      }),
    );

    scoped.effect("preserves input zones through chained calls and formatter caches", () =>
      Effect.gen(function* () {
        const { messages } = yield* load([
          {
            id: "chained",
            locales: {
              en: ".local $t = {|2006-01-02T15:04:06+10:00| :datetime} {{{$t :time timeZone=input}}}",
            },
          },
          { id: "floating", locales: { en: "{|2006-01-02T15:04:06| :time timeZone=input}" } },
          { id: "parameter", locales: { en: "{$when :time timeZone=input}" } },
        ]);
        const chained = yield* Effect.fromOption(Record.get(messages, "chained"));
        assert.strictEqual(spaced(chained({}, { locale: "en", bidiIsolation: "none" })), "3:04 PM");
        const floating = yield* Effect.fromOption(Record.get(messages, "floating"));
        assert.strictEqual(
          spaced(floating({}, { locale: "en", bidiIsolation: "none" })),
          "3:04 PM",
        );
        const parameter = yield* Effect.fromOption(Record.get(messages, "parameter"));
        const at = (when: string) =>
          spaced(parameter({ when }, { locale: "en", bidiIsolation: "none" }));
        assert.strictEqual(at("2006-01-02T15:04:06+10:00"), "3:04 PM");
        assert.strictEqual(at("2006-01-02T00:04:06-05:00"), "12:04 AM");
      }),
    );
  });
});
