// Compiles messages from MessageFormat sources with the Android target, for
// the tests.
// fallow-ignore-file code-duplication -- each target's harness lowers fixtures through its own target, and the testing package can't import the core
import * as Ir from "@thomasfosterau/effect-l10n/compiler/Ir";
import * as Lowering from "@thomasfosterau/effect-l10n/compiler/Lowering";
import { fallbackChain, Locale } from "@thomasfosterau/effect-l10n/Locale";
import { params } from "@thomasfosterau/effect-l10n/messageformat/Params";
import { parse } from "@thomasfosterau/effect-l10n/messageformat/Parser";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import * as Schema from "effect/Schema";
import { Options, target } from "../AndroidTarget";

const tag = Schema.decodeSync(Locale);

/** A message to compile: its ID, its source in each locale, and its metadata. */
export interface Source {
  readonly id: string;
  readonly locales: R.ReadonlyRecord<string, string>;
  readonly description?: string;
  readonly doNotTranslate?: boolean;
}

/** Project settings beyond its messages. */
export interface Settings {
  readonly timeZone?: string;
  /** Regional variants and their parents; a message without a text in one inherits. */
  readonly variants?: R.ReadonlyRecord<string, string>;
  /** Locales that hold translations but aren't served. */
  readonly layers?: ReadonlyArray<string>;
}

type Chains = R.ReadonlyRecord<string, Arr.NonEmptyReadonlyArray<Locale>>;

/** The IR of a message whose first locale is its source, in its own locales and each variant's. */
const irMessage = Effect.fn("irMessage")(function* (
  source: Source,
  chains: Chains,
  variants: ReadonlyArray<string>,
) {
  const models = yield* Effect.all(
    R.map(source.locales, (text) => parse(text)),
    {
      concurrency: 1,
    },
  );
  const first = yield* Effect.fromOption(Arr.head(R.values(models)));
  return new Ir.Message({
    id: source.id,
    doNotTranslate: source.doNotTranslate ?? false,
    ...R.getSomes({ description: Option.fromUndefinedOr(source.description) }),
    params: Arr.map(params(first), (p) => new Ir.Param(p)),
    locales: R.getSomes(
      R.map(chains, (chain, locale) => {
        const from = Arr.contains(variants, locale) ? chain : Arr.take(chain, 1);
        return Option.map(
          Arr.findFirst(from, (each) =>
            Option.map(R.get(models, each), (message) => [each, message] as const),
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

/** A lowered project of messages, its locales in first-seen order. */
export const project = Effect.fn("project")(function* (
  sources: ReadonlyArray<Source>,
  settings: Settings = {},
) {
  const { variants = {}, layers = [], ...rest } = settings;
  const written = Arr.flatMap(sources, (s) => R.keys(s.locales));
  const locales = Arr.map(
    Arr.difference(Arr.dedupe([...written, ...R.keys(variants)]), layers),
    (l) => tag(l),
  );
  const sourceLocale = tag(locales[0] ?? "en");
  const parents = R.map(variants, (parent) => tag(parent));
  const fallbacks = R.fromEntries(
    Arr.map(locales, (l) => [l, fallbackChain(l, { source: sourceLocale, parents })] as const),
  );
  const messages = yield* Effect.forEach(
    sources,
    (s) =>
      Effect.map(
        irMessage(s, fallbacks, R.keys(variants)),
        (ir) => Lowering.lowerMessage(ir, target)[0],
      ),
    { concurrency: 1 },
  );
  return new Lowering.Project({
    target: "android",
    sourceLocale,
    locales,
    fallbacks,
    variants: parents,
    messages,
    ...rest,
  });
});

/** Compiles messages with the given options to the Android target's files. */
export const emit = Effect.fn("emit")(function* (
  sources: ReadonlyArray<Source>,
  options: typeof Options.Encoded = { kotlin: false },
  settings: Settings = {},
) {
  const decoded = yield* Schema.decodeEffect(Options)(options);
  return yield* target.emit(yield* project(sources, settings), decoded);
});
