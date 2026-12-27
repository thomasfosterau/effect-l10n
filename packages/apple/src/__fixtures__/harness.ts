// Compiles messages from MessageFormat sources with the Apple target, for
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
import { Options, target } from "../AppleTarget";

const tag = Schema.decodeSync(Locale);

/** A message to compile: its ID, its source in each locale, and its metadata. */
export interface Source {
  readonly id: string;
  readonly locales: R.ReadonlyRecord<string, string>;
  readonly description?: string;
}

/** Project settings beyond its messages. */
export interface Settings {
  readonly timeZone?: string;
}

/** The IR of a message whose first locale is its source. */
const irMessage = Effect.fn("irMessage")(function* (source: Source) {
  const models = yield* Effect.all(
    R.map(source.locales, (text) => parse(text)),
    {
      concurrency: 1,
    },
  );
  const first = yield* Effect.fromOption(Arr.head(R.values(models)));
  return new Ir.Message({
    id: source.id,
    doNotTranslate: false,
    ...R.getSomes({ description: Option.fromUndefinedOr(source.description) }),
    params: Arr.map(params(first), (p) => new Ir.Param(p)),
    locales: R.map(
      models,
      (message, locale) =>
        new Ir.LocaleMessage({
          locale: tag(locale),
          from: tag(locale),
          source: source.locales[locale] ?? "",
          message,
        }),
    ),
  });
});

/** A lowered project of messages, its locales in first-seen order. */
export const project = Effect.fn("project")(function* (
  sources: ReadonlyArray<Source>,
  settings: Settings = {},
) {
  const messages = yield* Effect.forEach(
    sources,
    (s) => Effect.map(irMessage(s), (ir) => Lowering.lowerMessage(ir, target)[0]),
    { concurrency: 1 },
  );
  const locales = Arr.map(Arr.dedupe(Arr.flatMap(sources, (s) => R.keys(s.locales))), (l) =>
    tag(l),
  );
  const sourceLocale = tag(locales[0] ?? "en");
  return new Lowering.Project({
    target: "apple",
    sourceLocale,
    locales,
    fallbacks: R.fromEntries(
      Arr.map(locales, (l) => [l, fallbackChain(l, { source: sourceLocale })] as const),
    ),
    messages,
    ...settings,
  });
});

/** Compiles messages with the given options to the Apple target's files. */
export const emit = Effect.fn("emit")(function* (
  sources: ReadonlyArray<Source>,
  options: typeof Options.Encoded = {},
  settings: Settings = {},
) {
  const decoded = yield* Schema.decodeEffect(Options)(options);
  return yield* target.emit(yield* project(sources, settings), decoded);
});
