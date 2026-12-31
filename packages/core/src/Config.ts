/**
 * The project config, `effect-l10n.config.ts`: `defineConfig` types it as
 * it is written, so a locale outside `locales` is a compile error, and
 * `ProjectConfig` loads and decodes it, each target's options with that
 * target's own schema.
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";
import { Code, type Overrides, Severity } from "./Diagnostic";
import type { Format } from "./Exchange";
import { PseudoLocale } from "./internal/pseudo";
import { Locale } from "./Locale";
import type { MessageFunction } from "./messageformat/MessageFunction";
import { type Exports, ModuleLoader } from "./ModuleLoader";
import type { Translator } from "./Translator";

type TranslatorService = Translator["Service"];

/**
 * A schema for a target's options; it may not need services to decode.
 *
 * @category targets
 * @since 0.1.0
 */
export type OptionsSchema = Schema.Top & { readonly DecodingServices: never };

/**
 * A target as the config lists it: its name, its options as written, and
 * the schema that decodes them.
 *
 * @category targets
 * @since 0.1.0
 */
export interface Target<S extends OptionsSchema = OptionsSchema> {
  readonly target: string;
  readonly options: S["Encoded"];
  readonly schema: S;
  /** The implementation the compiler runs; a compiler `Target` sets it. */
  readonly plugin?: unknown;
}

const isTarget = (input: unknown): input is Target =>
  Predicate.isObject(input) &&
  Predicate.isString(input["target"]) &&
  Schema.isSchema(input["schema"]);

/**
 * Declares a target for the config: `defineTarget("web", WebOptions)` gives
 * the `web({ ... })` function a config calls, typed by the schema. It has no
 * implementation, so the compiler reports it as `unknown-target`; target
 * packages use the compiler's `Target.make`, which sets one.
 *
 * @category targets
 * @since 0.1.0
 */
export const defineTarget =
  <S extends OptionsSchema>(target: string, schema: S) =>
  (options: S["Encoded"]): Target<S> => ({ target, options, schema });

const isFunction = (input: unknown): input is MessageFunction =>
  Predicate.isObject(input) &&
  Predicate.isString(input["name"]) &&
  Predicate.isFunction(input["call"]);

const isTranslator = (input: unknown): input is TranslatorService =>
  Predicate.isObject(input) && Predicate.isFunction(input["translate"]);

const isFormat = (input: unknown): input is Format =>
  Predicate.isObject(input) &&
  Array.isArray(input["extensions"]) &&
  Predicate.isFunction(input["write"]) &&
  Predicate.isFunction(input["read"]);

const isCode = Schema.is(Code);

/** Severity overrides by code; an unknown code, such as a typo, is a config error. */
const Severities = Schema.Record(Schema.String, Severity).pipe(
  Schema.check(
    Schema.makeFilter(
      (severities) =>
        Option.match(
          Array.findFirst(Record.keys(severities), (key) => !isCode(key)),
          { onNone: () => true, onSome: (key) => `severities has ${key}, which isn't a code` },
        ),
      {
        identifier: "SeverityCodes",
        title: "severity codes",
        description: "every severities key is a diagnostic code",
      },
    ),
  ),
  Schema.decodeTo(Schema.Record(Code, Schema.optionalKey(Severity))),
);

const zoneFormat = Option.liftThrowable(
  (zone: string) => new Intl.DateTimeFormat("en", { timeZone: zone }),
);

/** A zone by name: not every platform knows an offset such as `+10:00` as one. */
const TimeZone = Schema.String.check(
  Schema.makeFilter(
    (zone) =>
      (!/^[+-]/.test(zone) && Option.isSome(zoneFormat(zone))) ||
      `${zone} isn't an IANA time zone name, such as Australia/Melbourne`,
    {
      identifier: "TimeZoneName",
      title: "time zone name",
      description: "an IANA time zone name",
    },
  ),
);

const Translations = Schema.Struct({
  format: Schema.Literals(["json", "xliff2"]).annotateKey({
    description: "The translation files' format; `xliff2` isn't read yet",
  }),
  dir: Schema.String.annotateKey({
    description: "The directory they are in, relative to the config",
  }),
  modules: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))).annotateKey({
    description: "Whether to load TypeScript translation modules too, which runs them",
  }),
});

/**
 * Guidance for the translator, such as a glossary, tone or form of address:
 * for every locale, or `all` for every locale and `locales` for some.
 *
 * @category schemas
 * @since 0.3.0
 */
export const Instructions = Schema.Union([
  Schema.String,
  Schema.Struct({
    all: Schema.optionalKey(Schema.String).annotateKey({
      description: "Guidance for every locale",
    }),
    locales: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)).annotateKey({
      description: "Guidance for some locales, which follows `all`",
    }),
  }),
]);

/**
 * @category models
 * @since 0.3.0
 */
export type Instructions = typeof Instructions.Type;

/**
 * The config schema. Decoding canonicalises locales and fills defaults:
 * no layers, variants, code to look for unused messages in, fallbacks, pseudo-locales, exchange formats, functions, targets, required
 * review or severity overrides, JSON translations in `translations/`, and output in `generated/l10n/`, one
 * directory per target.
 *
 * @category schemas
 * @since 0.1.0
 */
export const Config = Schema.Struct({
  sourceLocale: Locale.annotateKey({
    description: "The locale the catalogs are written in; one of `locales`",
  }),
  locales: Schema.NonEmptyArray(Locale).annotateKey({ description: "The locales the app serves" }),
  layers: Schema.Array(Locale)
    .pipe(Schema.withDecodingDefaultKey(Effect.succeed([])))
    .annotateKey({
      description: "Locales that hold text their variants share and aren't served themselves",
    }),
  variants: Schema.Record(Schema.String, Locale).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed({})),
    Schema.annotateKey({
      description: "Regional variants and their parents; a variant holds only what differs",
    }),
  ),
  fallbacks: Schema.Record(Schema.String, Schema.Array(Locale)).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed({})),
    Schema.annotateKey({
      description: "The locales to fall back along, for a locale whose CLDR parents aren't right",
    }),
  ),
  pseudoLocales: Schema.Array(PseudoLocale)
    .pipe(Schema.withDecodingDefaultKey(Effect.succeed([])))
    .annotateKey({ description: "Pseudo-locales to generate, for development only" }),
  catalogs: Schema.NonEmptyArray(Schema.String).annotateKey({
    description: "Globs of the modules that export the messages, relative to the config",
  }),
  outDir: Schema.String.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("generated/l10n")),
  ).annotateKey({ description: "Where the output goes, in a directory per target" }),
  translations: Translations.pipe(
    Schema.withDecodingDefaultKey(
      Effect.succeed({ format: "json" as const, dir: "translations", modules: false }),
    ),
    Schema.annotateKey({
      description: "Where the translations are; JSON files in `translations/` without it",
    }),
  ),
  exchange: Schema.Array(Schema.declare(isFormat, { expected: "an exchange Format" })).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([])),
    Schema.annotateKey({
      description:
        "The file formats `export` and `import` use beside flat JSON, such as `Xliff.xliff2()`",
    }),
  ),
  functions: Schema.Array(Schema.declare(isFunction, { expected: "a MessageFunction" })).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([])),
    Schema.annotateKey({ description: "The project's own MessageFormat functions" }),
  ),
  targets: Schema.Array(Schema.declare(isTarget, { expected: "a target" })).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([])),
    Schema.annotateKey({ description: "What to compile the messages to, such as `web({ … })`" }),
  ),
  usedIn: Schema.Array(Schema.String)
    .pipe(Schema.withDecodingDefaultKey(Effect.succeed([])))
    .annotateKey({
      description: "Globs of the app's own code, for `validate` to find unused messages",
    }),
  requiresReview: Schema.Boolean.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(false)),
  ).annotateKey({ description: "Whether a person must review every translation before it ships" }),
  timeZone: Schema.optionalKey(TimeZone).annotateKey({
    description: "The IANA time zone dates and times are in; without it, the host's",
  }),
  severities: Severities.pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))).annotateKey({
    description: "Severity overrides, by diagnostic code",
  }),
  translator: Schema.optionalKey(
    Schema.declare(isTranslator, { expected: "a Translator" }),
  ).annotateKey({ description: "The service that `translate` drafts translations with" }),
  instructions: Schema.optionalKey(Instructions).annotateKey({
    description: "Guidance for the translator, such as a glossary or a tone",
  }),
}).check(
  Schema.makeFilter(
    (config) =>
      config.instructions === undefined || Predicate.isString(config.instructions)
        ? true
        : Option.match(
            Array.findFirst(
              Record.keys(config.instructions.locales ?? {}),
              (key) => !Array.some(config.locales, (locale) => locale === key),
            ),
            {
              onNone: () => true,
              onSome: (key) => `instructions.locales has ${key}, which isn't in locales`,
            },
          ),
    {
      identifier: "InstructionsForLocales",
      title: "instructions for locales",
      description: "every instructions.locales key is one of locales",
    },
  ),
  Schema.makeFilter(
    (config) =>
      Array.contains(config.locales, config.sourceLocale) ||
      `sourceLocale ${config.sourceLocale} must be one of locales`,
    {
      identifier: "SourceLocaleInLocales",
      title: "sourceLocale in locales",
      description: "sourceLocale is one of locales",
    },
  ),
  Schema.makeFilter(
    (config) =>
      Option.match(
        Array.findFirst(
          Record.keys(config.fallbacks),
          (key) => !Array.some(config.locales, (locale) => locale === key),
        ),
        { onNone: () => true, onSome: (key) => `fallbacks has ${key}, which isn't in locales` },
      ),
    {
      identifier: "FallbacksForLocales",
      title: "fallbacks for locales",
      description: "every fallbacks key is one of locales",
    },
  ),
  Schema.makeFilter(
    (config) =>
      Option.match(
        Array.findFirst(
          config.layers,
          (layer) => layer === config.sourceLocale || Array.contains(config.locales, layer),
        ),
        { onNone: () => true, onSome: (layer) => `layers has ${layer}, which is in locales` },
      ),
    {
      identifier: "LayersNotServed",
      title: "layers not served",
      description: "no layer is one of locales",
    },
  ),
  Schema.makeFilter(
    (config) =>
      Option.match(
        Array.findFirst(config.pseudoLocales, (pseudo) =>
          Array.some([...config.locales, ...config.layers], (locale) => locale === pseudo),
        ),
        {
          onNone: () => true,
          onSome: (pseudo) => `pseudoLocales has ${pseudo}, which is in locales or layers`,
        },
      ),
    {
      identifier: "PseudoLocalesGenerated",
      title: "pseudo-locales generated",
      description: "no pseudo-locale is one of locales or layers",
    },
  ),
  Schema.makeFilter((config) => Option.getOrElse(variantProblem(config), () => true), {
    identifier: "VariantsOfKnownLocales",
    title: "variants of known locales",
    description: "every variant and its parent are locales or layers, without cycles",
  }),
);

/** What is wrong with a config's `variants`, if anything. */
const variantProblem = (config: {
  readonly sourceLocale: string;
  readonly locales: ReadonlyArray<string>;
  readonly layers: ReadonlyArray<string>;
  readonly variants: Record.ReadonlyRecord<string, string>;
  readonly fallbacks: Record.ReadonlyRecord<string, unknown>;
}): Option.Option<string> => {
  const known = [...config.locales, ...config.layers];
  const parentOf = (locale: string) => Record.get(config.variants, locale);
  const cycles = (locale: string, seen: ReadonlyArray<string>): boolean =>
    Option.exists(
      parentOf(locale),
      (path) => Array.contains(seen, path) || cycles(path, [...seen, path]),
    );
  return Array.findFirst(Record.toEntries(config.variants), ([variant, parent]) =>
    variant === config.sourceLocale
      ? Option.some(`variants has ${variant}, the source locale`)
      : !Array.contains(known, variant)
        ? Option.some(`variants has ${variant}, which isn't in locales or layers`)
        : !Array.contains(known, parent)
          ? Option.some(
              `variants gives ${variant} the parent ${parent}, which isn't in locales or layers`,
            )
          : Record.has(config.fallbacks, variant)
            ? Option.some(`${variant} is in both variants and fallbacks`)
            : cycles(variant, [variant])
              ? Option.some(`the parents of ${variant} form a cycle`)
              : Option.none(),
  );
};

/**
 * The decoded config.
 *
 * @category models
 * @since 0.1.0
 */
export type Config = typeof Config.Type;

/**
 * A config as written, with its locales as a literal union `L`.
 *
 * @category models
 * @since 0.1.0
 */
export interface Input<L extends string, Y extends string = never> {
  readonly sourceLocale: NoInfer<L>;
  readonly locales: ReadonlyArray<L>;
  /**
   * Locales that hold translations shared by their variants but aren't
   * served themselves, such as `en-001` for `en-AU` and `en-GB`.
   */
  readonly layers?: ReadonlyArray<Y>;
  /**
   * Regional variants and their parents, such as `{ "en-AU": "en-001" }`.
   * A variant holds only what differs from its parent's chain, so it is
   * never missing a translation.
   */
  readonly variants?: { readonly [K in NoInfer<L | Y>]?: NoInfer<L | Y> };
  readonly fallbacks?: { readonly [K in NoInfer<L>]?: ReadonlyArray<NoInfer<L | Y>> };
  /**
   * Pseudo-locales to generate from the source and serve beside `locales`:
   * `en-XA` is accented, about 30% longer and in brackets, and `ar-XB` is
   * mirrored right to left. They are for development, so leave them out of a
   * release build.
   */
  readonly pseudoLocales?: ReadonlyArray<PseudoLocale>;
  readonly catalogs: readonly [string, ...Array<string>];
  readonly outDir?: string;
  readonly translations?: typeof Translations.Encoded;
  /**
   * The file formats `export` and `import` use for translation tools, beside
   * flat JSON; the extension of the files' path chooses one.
   */
  readonly exchange?: ReadonlyArray<Format>;
  readonly functions?: ReadonlyArray<MessageFunction>;
  readonly targets?: ReadonlyArray<Target>;
  /**
   * The app's own code, as globs like `catalogs`, such as
   * `["src/*.{ts,svelte}"]`. `validate` reports a message that nothing in
   * it names as `unused-message`; without it, nothing looks.
   */
  readonly usedIn?: ReadonlyArray<string>;
  /**
   * Whether a person must review every translation before it ships: one that
   * is `new`, `stale`, or has no recorded state is an
   * `unreviewed-translation` error. A message's own `requiresReview` wins.
   */
  readonly requiresReview?: boolean;
  /**
   * The IANA time zone dates and times are in, such as `Australia/Melbourne`,
   * unless a placeholder or the running app sets another; the host's without it.
   */
  readonly timeZone?: string;
  /**
   * Severity overrides by code, such as `{ "missing-translation": "warning" }`;
   * an unknown code is an error.
   */
  readonly severities?: Overrides;
  /** The machine translator `effect-l10n translate` drafts translations with. */
  readonly translator?: TranslatorService;
  /** Guidance each request to the translator carries: for every locale, or some. */
  readonly instructions?:
    | string
    | {
        readonly all?: string;
        readonly locales?: { readonly [K in NoInfer<L>]?: string };
      };
}

/**
 * Types a config: `sourceLocale`, `variants` and `fallbacks` must name
 * `locales` or `layers`.
 *
 * @category constructors
 * @since 0.1.0
 */
export const defineConfig = <
  const L extends string,
  const Y extends string = never,
  const C extends Input<L, Y> = Input<L, Y>,
>(
  config: C & Input<L, Y>,
): C => config;

/**
 * The locales a config declares, such as `"en" | "de"`.
 *
 * @category type-level
 * @since 0.1.0
 */
export type LocaleOf<C> = C extends { readonly locales: ReadonlyArray<infer L> } ? L : never;

/**
 * A config failed to load or decode; `details` lists each problem with its
 * path.
 *
 * @category errors
 * @since 0.1.0
 */
export class ConfigError extends Schema.TaggedError<
  ConfigError,
  { readonly brand: unique symbol }
>()("ConfigError", { file: Schema.optionalKey(Schema.String), details: Schema.String }) {
  /** effect-l10n's name for this error. */
  readonly code = "config-error";
  override get message(): string {
    return this.file === undefined ? this.details : `${this.file}: ${this.details}`;
  }
}

const formatter = SchemaIssue.makeFormatterDefault();

const configError = (file: Option.Option<string>, prefix: string, error: Schema.SchemaError) => {
  const details = `${prefix}${formatter(error.issue)}`;
  return Option.match(file, {
    onNone: () => new ConfigError({ details }),
    onSome: (path) => new ConfigError({ file: path, details }),
  });
};

/**
 * Decodes a config, then each target's options with its own schema.
 *
 * @category decoding
 * @since 0.1.0
 */
export const decode = (
  input: Exports[string],
  file: Option.Option<string> = Option.none(),
): Effect.Effect<Config, ConfigError> =>
  Schema.decodeUnknownEffect(Config, { errors: "all" })(input).pipe(
    Effect.mapError((error) => configError(file, "", error)),
    Effect.tap((config) =>
      Effect.forEach(
        config.targets,
        (target, index) =>
          Schema.decodeUnknownEffect(target.schema)(target.options).pipe(
            Effect.mapError((error) =>
              configError(file, `targets[${index}] (${target.target}).options: `, error),
            ),
          ),
        { concurrency: 1, discard: true },
      ),
    ),
  );

/**
 * The project config service.
 *
 * @category services
 * @since 0.1.0
 */
export class ProjectConfig extends Context.Service<ProjectConfig, Config>()(
  "@thomasfosterau/effect-l10n/ProjectConfig",
) {
  /** Loads the config module at `file` and decodes its default export. */
  static readonly load = (file: string): Effect.Effect<Config, ConfigError, ModuleLoader> =>
    Effect.gen(function* () {
      const loader = yield* ModuleLoader;
      const exports = yield* loader
        .load(file)
        .pipe(Effect.mapError((error) => new ConfigError({ file, details: error.message })));
      return yield* decode(exports["default"], Option.some(file));
    });

  /** The config module at `file`, as a layer. */
  static readonly layer = (file: string): Layer.Layer<ProjectConfig, ConfigError, ModuleLoader> =>
    Layer.effect(ProjectConfig, ProjectConfig.load(file));

  /** A config given as a value, for tests. */
  static readonly layerTest = (
    config: Input<string, string>,
  ): Layer.Layer<ProjectConfig, ConfigError> => Layer.effect(ProjectConfig, decode(config));
}
