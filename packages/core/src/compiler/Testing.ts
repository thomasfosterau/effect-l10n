/**
 * A test kit for targets: lowers MessageFormat sources for a target without
 * a project on disk, and compares what its output formats with the reference
 * formatter. It works in any test runner.
 *
 * @since 0.3.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type { OptionsSchema } from "../Config";
import { optionalKey } from "../internal/optional";
import { fallbackChain, Locale } from "../Locale";
import { Formatter, formatToString } from "../messageformat/Formatter";
import { DraftFunctions, FunctionRegistry } from "../messageformat/FunctionRegistry";
import { params as paramsOf } from "../messageformat/Params";
import { parse, parseResult } from "../messageformat/Parser";
import { check } from "../messageformat/Validation";
import * as Samples from "./internal/samples";
import * as Ir from "./Ir";
import * as Lowering from "./Lowering";
import type { FileTree, Target } from "./Target";

/**
 * A message to compile: its ID, its MessageFormat source in each locale, and
 * its metadata. A locale it has no text in falls back along its chain.
 *
 * @category models
 * @since 0.3.0
 */
export interface Source {
  readonly id: string;
  readonly locales: Record.ReadonlyRecord<string, string>;
  readonly description?: string;
  readonly doNotTranslate?: boolean;
}

/**
 * Project settings beyond its messages.
 *
 * - `timeZone`: the project's time zone.
 * - `variants`: regional variants and their parents.
 * - `layers`: locales that hold translations but aren't served.
 *
 * @category models
 * @since 0.3.0
 */
export interface Settings {
  readonly timeZone?: string;
  readonly variants?: Record.ReadonlyRecord<string, string>;
  readonly layers?: ReadonlyArray<string>;
}

/**
 * A parameter's value in a {@link Case}.
 *
 * @category models
 * @since 0.3.0
 */
export type Param = string | number | boolean | Date | ReadonlyArray<string>;

/**
 * Parameters by name.
 *
 * @category models
 * @since 0.3.0
 */
export type Params = Record.ReadonlyRecord<string, Param>;

/**
 * A message to format in one of its locales. Cases that share a message
 * share its `source`; different messages have different IDs.
 *
 * @category models
 * @since 0.3.0
 */
export interface Case {
  readonly source: Source;
  readonly locale: string;
  readonly params: Params;
}

const tag = Schema.decodeSync(Locale);

type Chains = Record.ReadonlyRecord<string, Array.NonEmptyReadonlyArray<Locale>>;

/** The IR of a message in every locale, each with the first text along its chain. */
const irMessage = Effect.fnUntraced(function* (source: Source, chains: Chains) {
  const models = yield* Effect.all(
    Record.map(source.locales, (text) => parse(text)),
    { concurrency: 1 },
  );

  return new Ir.Message({
    id: source.id,
    doNotTranslate: source.doNotTranslate ?? false,
    ...optionalKey("description", Option.fromUndefinedOr(source.description)),
    params: Array.map(
      Array.flatMap(Option.toArray(Array.head(Record.values(models))), (first) => paramsOf(first)),
      (param) => new Ir.Param(param),
    ),
    locales: Record.getSomes(
      Record.map(chains, (chain, locale) => {
        const from = source.doNotTranslate === true ? Array.takeRight(chain, 1) : chain;
        return Option.map(
          Array.findFirst(from, (each) =>
            Option.map(Record.get(models, each), (message) => [each, message] as const),
          ),
          ([each, message]) =>
            new Ir.LocaleMessage({
              locale: tag(locale),
              from: each,
              source: source.locales[each] ?? "",
              message,
            }),
        );
      }),
    ),
  });
});

/** The lowered project, and what lowering says the target can't express. */
const lower = Effect.fnUntraced(function* (
  target: Lowering.TargetInfo,
  sources: ReadonlyArray<Source>,
  settings: Settings,
) {
  const { variants = {}, layers = [], timeZone } = settings;
  const written = Array.flatMap(sources, (source) => Record.keys(source.locales));
  const locales = Array.map(
    Array.difference(Array.dedupe([...written, ...Record.keys(variants)]), layers),
    (line) => tag(line),
  );
  const sourceLocale = tag(locales[0] ?? "en");
  const parents = Record.map(variants, (parent) => tag(parent));
  const fallbacks = Record.fromEntries(
    Array.map(
      locales,
      (locale) => [locale, fallbackChain(locale, { source: sourceLocale, parents })] as const,
    ),
  );
  const lowered = yield* Effect.forEach(
    sources,
    (source) => Effect.map(irMessage(source, fallbacks), (ir) => Lowering.lowerMessage(ir, target)),
    { concurrency: 1 },
  );

  return {
    project: new Lowering.Project({
      target: target.name,
      sourceLocale,
      ...optionalKey("timeZone", Option.fromUndefinedOr(timeZone)),
      locales,
      fallbacks,
      ...optionalKey(
        "variants",
        Option.liftPredicate(parents, Predicate.not(Record.isEmptyReadonlyRecord)),
      ),
      messages: Array.map(lowered, ([message]) => message),
    }),
    diagnostics: Array.flatMap(lowered, ([, diagnostics]) => diagnostics),
  };
});

/**
 * Lowers messages for a target, as the compiler does before it calls `emit`.
 * The project's locales are in first-seen order, the first its source.
 *
 * @category compiling
 * @since 0.3.0
 */
export const project = Effect.fn("Testing.project")(function* (
  target: Lowering.TargetInfo,
  sources: ReadonlyArray<Source>,
  settings: Settings = {},
) {
  return (yield* lower(target, sources, settings)).project;
});

/**
 * The files a target emits for messages, to compare with golden files.
 *
 * @example
 * ```ts
 * const files = yield* Testing.emit(target, { file: "app.json" }, [
 *   { id: "greeting", locales: { en: "Hello, {$name}!", de: "Hallo, {$name}!" } },
 * ]);
 * ```
 *
 * @category compiling
 * @since 0.3.0
 */
export const emit = Effect.fn("Testing.emit")(function* <S extends OptionsSchema>(
  target: Target<S>,
  options: S["Encoded"],
  sources: ReadonlyArray<Source>,
  settings: Settings = {},
) {
  const decoded = yield* Schema.decodeEffect(target.options)(options);
  return yield* target.emit(yield* project(target, sources, settings), decoded);
});

/**
 * The reference formatter with every default function, drafts included, which
 * {@link compare} needs.
 *
 * @category layers
 * @since 0.3.0
 */
export const reference: Layer.Layer<Formatter> = Formatter.layer.pipe(
  Layer.provide(FunctionRegistry.layer),
  Layer.provide(Layer.succeed(DraftFunctions, true)),
);

/**
 * Cases for {@link compare}: plural, ordinal, percent, string and nested
 * selection, exact keys, offsets, markup, dates and currencies, each in seven
 * locales that between them use every plural category, with numbers that
 * reach each of them.
 *
 * @category cases
 * @since 0.3.0
 */
export const samples: () => ReadonlyArray<Case> = Samples.samples;

const Properties = {
  locale: Schema.optionalKey(Schema.String),
  params: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        name: Schema.String,
        value: Schema.Union([Schema.String, Schema.Finite, Schema.Boolean]),
      }),
    ),
  ),
};

const Suite = Schema.fromJsonString(
  Schema.Struct({
    defaultTestProperties: Schema.optionalKey(Schema.Struct(Properties)),
    tests: Schema.Array(Schema.Struct({ src: Schema.String, ...Properties })),
  }),
);

/** Whether a source is a message a target would be given. */
const isValid = (text: string): boolean =>
  Result.match(parseResult(text), {
    onFailure: () => false,
    onSuccess: (message) =>
      !text.includes(":test:") &&
      !Array.some(check(message), (diagnostic) => diagnostic.severity === "error"),
  });

/**
 * Cases from the text of the MessageFormat Working Group's test suite files
 * (`test/tests/**\/*.json` in `unicode-org/message-format-wg`): the valid
 * messages, without the suite's own `:test:` functions.
 *
 * @category cases
 * @since 0.3.0
 */
export const conformance = Effect.fn("Testing.conformance")(function* (
  files: ReadonlyArray<string>,
) {
  const suites = yield* Effect.forEach(files, (text) => Schema.decodeEffect(Suite)(text), {
    concurrency: 1,
  });

  const tests = Array.flatMap(suites, (suite) =>
    Array.map(suite.tests, (test) => ({ ...suite.defaultTestProperties, ...test })),
  );
  return Array.map(
    Array.filter(tests, ({ src }) => isValid(src)),
    ({ src, locale = "en-US", params = [] }, index): Case => ({
      source: { id: `conformance${index}`, locales: { [locale]: src } },
      locale,
      params: Record.fromEntries(Array.map(params, ({ name, value }) => [name, value] as const)),
    }),
  );
});

/**
 * What a target emitted: its files, the lowered project they are from and
 * the decoded options.
 *
 * @category models
 * @since 0.3.0
 */
export interface Output<S extends OptionsSchema> {
  readonly files: FileTree;
  readonly project: Lowering.Project;
  readonly options: S["Type"];
}

/**
 * Formats a message as an app that has the emitted files would.
 *
 * @category models
 * @since 0.3.0
 */
export type Format<E = never, R = never> = (
  id: string,
  locale: string,
  params: Params,
) => Effect.Effect<string, E, R>;

/**
 * How to run a target's output.
 *
 * - `load`: reads the emitted files, and gives a function that formats with
 *   them: by importing them, or by doing what the platform does.
 * - `params`: a case's parameters as the target's accessors take them, or
 *   none to skip a case they can't be called for.
 * - `bidiIsolation`: how the target isolates placeholders with these options,
 *   `default` if left out.
 *
 * @category models
 * @since 0.3.0
 */
export interface Harness<S extends OptionsSchema, E = never, R = never, E2 = never, R2 = never> {
  readonly target: Target<S>;
  readonly options: S["Encoded"];
  readonly load: (output: Output<S>) => Effect.Effect<Format<E, R>, E2, R2>;
  readonly params?: (message: Lowering.Message, params: Params) => Option.Option<Params>;
  readonly bidiIsolation?: "default" | "none";
}

/**
 * A case that a target's output formats differently from the reference.
 *
 * @category models
 * @since 0.3.0
 */
export interface Mismatch {
  readonly source: string;
  readonly locale: string;
  readonly params: Params;
  readonly expected: string;
  readonly actual: string;
}

/**
 * What {@link compare} found. Check `compared` too, so that a target can't
 * pass by reporting every message as unsupported.
 *
 * @category models
 * @since 0.3.0
 */
export interface Report {
  readonly compared: number;
  readonly skipped: number;
  readonly mismatches: ReadonlyArray<Mismatch>;
}

/**
 * Compiles the cases' messages as one project and formats each case with the
 * output and with the reference formatter. It skips a message in a locale
 * where lowering or the target's `check` reports something unsupported. A
 * case in a locale the message has no text in compares the text it falls back
 * to, in the locale {@link Lowering.formatLocale} gives.
 *
 * @example
 * ```ts
 * const report = yield* Testing.compare({ target, options: {}, load }, Testing.samples());
 * assert.deepStrictEqual(report.mismatches, []);
 * assert.isAbove(report.compared, 1000);
 * ```
 *
 * @category comparing
 * @since 0.3.0
 */
export const compare = Effect.fn("Testing.compare")(function* <
  S extends OptionsSchema,
  E = never,
  R = never,
  E2 = never,
  R2 = never,
>(harness: Harness<S, E, R, E2, R2>, cases: ReadonlyArray<Case>) {
  const { target, load, params: adapt = (_, params) => Option.some(params) } = harness;
  const options = yield* Schema.decodeEffect(target.options)(harness.options);
  const sources = Record.fromEntries(
    Array.map(cases, (current) => [current.source.id, current.source] as const),
  );
  const lowered = yield* lower(target, Record.values(sources), {});
  const files = yield* target.emit(lowered.project, options);
  const format = yield* load({ files, project: lowered.project, options });
  const messages = Record.fromEntries(
    Array.map(lowered.project.messages, (message) => {
      const unsupported = [
        ...Array.filter(lowered.diagnostics, (diagnostic) => diagnostic.messageId === message.id),
        ...(target.check?.(message, options) ?? []),
      ];
      return [
        message.id,
        { message, unsupported: Array.map(unsupported, ({ locale }) => locale) },
      ] as const;
    }),
  );
  const runnable = Array.getSomes(
    Array.map(cases, ({ source, locale, params }) =>
      Record.get(messages, source.id).pipe(
        Option.filter(({ unsupported }) => !Array.contains(unsupported, locale)),
        Option.flatMap(({ message }) => adapt(message, params)),
        Option.map((adapted) => ({ source, locale, params: adapted })),
      ),
    ),
  );
  const found = yield* Effect.forEach(
    runnable,
    Effect.fnUntraced(function* ({ source, locale, params }) {
      const own = messages[source.id]?.message.locales[locale];
      const text = source.locales[own?.from ?? locale] ?? "";
      const { value: expected } = yield* formatToString(yield* parse(text), {
        locale: own === undefined ? locale : Lowering.formatLocale(own),
        bidiIsolation: harness.bidiIsolation ?? "default",
        params,
      });
      const actual = yield* format(source.id, locale, params);

      return expected === actual
        ? Option.none<Mismatch>()
        : Option.some<Mismatch>({ source: text, locale, params, expected, actual });
    }),
    { concurrency: 1 },
  );

  const report: Report = {
    compared: runnable.length,
    skipped: cases.length - runnable.length,
    mismatches: Array.getSomes(found),
  };
  return report;
});
