// Runs a message as an Apple app would, from the emitted String Catalog: it
// follows the accessor's decisions (plural ones by the vendored CLDR rules),
// looks the resource up, picks its plural variation with the locale's plural
// rules (as Foundation does), and fills in values formatted by the reference
// formatter. The Swift formatting of those values is checked on macOS instead.
import {
  evaluate,
  formatArgs,
  type Inputs,
  resolveSelector,
  selectionOf,
  shareResources,
  typesOf,
} from "@thomasfosterau/effect-l10n/compiler/internal/native";
import type * as Lowering from "@thomasfosterau/effect-l10n/compiler/Lowering";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import * as Schema from "effect/Schema";
import type { Options } from "../AppleTarget";
import { dispatchInLocale, dispatchesIn, formatLocaleOf } from "../internal/fallback";
import { resourceOptions } from "../internal/format";

export class SimulationFailed extends Schema.TaggedError<
  SimulationFailed,
  { readonly brand: unique symbol }
>()("SimulationFailed", { details: Schema.String }) {}

const Variation = Schema.Struct({
  stringUnit: Schema.Struct({ state: Schema.String, value: Schema.String }),
});

const Localization = Schema.Struct({
  stringUnit: Schema.Struct({ state: Schema.String, value: Schema.String }),
  substitutions: Schema.optionalKey(
    Schema.Record(
      Schema.String,
      Schema.Struct({
        argNum: Schema.Int,
        formatSpecifier: Schema.String,
        variations: Schema.Struct({ plural: Schema.Record(Schema.String, Variation) }),
      }),
    ),
  ),
});

/** The parts of a String Catalog the simulator reads. */
export const Catalog = Schema.fromJsonString(
  Schema.Struct({
    sourceLanguage: Schema.String,
    strings: Schema.Record(
      Schema.String,
      Schema.Struct({ localizations: Schema.Record(Schema.String, Localization) }),
    ),
  }),
);

export type Catalog = typeof Catalog.Type;

/** Foundation's integer for a plural rule. */
const countOf = (n: number): number => (Number.isFinite(n) ? Math.trunc(n) : 0);

/** Fills `%N$@` and `%%` in a format string. */
const fill = (
  format: string,
  args: ReadonlyArray<string>,
): Effect.Effect<string, SimulationFailed> =>
  Effect.gen(function* () {
    const unknown = format.replaceAll(/%%|%\d+\$@/g, "").match(/%[^%]*/);
    if (unknown !== null) {
      return yield* new SimulationFailed({
        details: `unexpected specifier in ${format}`,
      });
    }
    return format.replaceAll(/%%|%(\d+)\$@/g, (match, index: string) =>
      match === "%%" ? "%" : (args[Number(index) - 1] ?? ""),
    );
  });

/**
 * A resource's text in a locale, or in the first it inherits from that has
 * it, as Foundation would format it: plural rules read `formatLocale`, the
 * locale the looked-up text is from when that is another language or script.
 */
const lookup = (
  catalog: Catalog,
  key: string,
  locale: string,
  formatLocale: string,
  args: ReadonlyArray<string>,
  counts: ReadonlyArray<number>,
  ancestors: ReadonlyArray<string>,
): Effect.Effect<string, SimulationFailed> =>
  Effect.gen(function* () {
    const localization = yield* Effect.fromOption(
      Arr.findFirst([locale, ...ancestors], (each) =>
        Option.fromUndefinedOr(catalog.strings[key]?.localizations[each]),
      ),
    ).pipe(
      Effect.mapError(
        () => new SimulationFailed({ details: `no ${locale} localization of ${key}` }),
      ),
    );
    const value = localization.stringUnit.value;
    const substituted = yield* Option.match(Option.fromUndefinedOr(localization.substitutions), {
      onNone: () => Effect.succeed(value),
      onSome: (subs) =>
        Effect.forEach(
          R.toEntries(subs),
          ([name, sub]) =>
            Effect.gen(function* () {
              const n = counts[sub.argNum - args.length - 1] ?? Number.NaN;
              const category = new Intl.PluralRules(formatLocale).select(countOf(n));
              const chosen = sub.variations.plural[category] ?? sub.variations.plural["other"];
              if (chosen === undefined) {
                return yield* new SimulationFailed({
                  details: `${key} has no ${category} variation`,
                });
              }
              return [name, chosen.stringUnit.value] as const;
            }),
          { concurrency: 1 },
        ).pipe(
          Effect.map((pairs) =>
            Arr.reduce(pairs, value, (text, [name, replacement]) =>
              text.replaceAll(`%#@${name}@`, replacement),
            ),
          ),
        ),
    });
    return yield* fill(substituted, args);
  });

/** Where a message's text is looked up, if not only in its own locale. */
export interface Where {
  /** The localizations a regional variant inherits from. */
  readonly ancestors?: ReadonlyArray<string>;
  /** The locale a `LocalizedStringResource` made in the message's is shown in. */
  readonly shownIn?: string;
}

/** A message's text in a locale, as the generated Swift would return it. */
export const simulate = (
  catalog: Catalog,
  message: Lowering.Message,
  locale: string,
  params: Inputs,
  options: Pick<Options, "bidiIsolation" | "markup">,
  { ancestors = [], shownIn }: Where = {},
) =>
  Effect.gen(function* () {
    const lowered = yield* Effect.fromOption(R.get(message.locales, locale)).pipe(
      Effect.mapError(() => new SimulationFailed({ details: `no ${locale} in ${message.id}` })),
    );
    // A text from another language or script formats in its own locale.
    const format = formatLocaleOf(locale, String(lowered.from));
    const names = R.keys(typesOf(message));
    const resources = resourceOptions(options);
    const nfcParams = R.mapKeys(params, (k) => k.normalize("NFC"));
    const numberOf = (selector: string) =>
      selectionOf(resolveSelector(lowered.declarations, names, selector), nfcParams);
    const shared =
      shownIn === undefined ? {} : shareResources(message, dispatchesIn(message, resources));
    const dispatch = shared[locale]?.dispatch ?? dispatchInLocale(message, lowered, resources);
    const resource = yield* Effect.fromOption(
      evaluate(message, locale, dispatch, params, format),
    ).pipe(Effect.mapError(() => new SimulationFailed({ details: `no branch of ${message.id}` })));
    const args = yield* formatArgs(resource, format, params, options.bidiIsolation);
    const numbers =
      resource.counts !== undefined
        ? Arr.map(resource.counts, (value) => selectionOf(value, nfcParams))
        : P.isTagged(resource.body, "Plural")
          ? [numberOf(resource.body.selector.name)]
          : [];
    const shown = shownIn ?? locale;
    const shownLowered = R.get(message.locales, shown);
    const pluralLocale = Option.match(shownLowered, {
      onNone: () => format,
      onSome: (l) => formatLocaleOf(shown, String(l.from)),
    });
    return yield* lookup(catalog, resource.key, shown, pluralLocale, args, numbers, ancestors);
  });
