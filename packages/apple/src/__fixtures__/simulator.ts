// Runs a message as an Apple app would, from the emitted String Catalog: it
// follows the accessor's decisions (plural ones by the vendored CLDR rules),
// looks the resource up, picks its plural variation with the locale's plural
// rules (as Foundation does), and fills in values formatted by the reference formatter. The Swift formatting of
// those values is checked on macOS instead.
import type * as Lowering from "@thomasfosterau/effect-l10n/compiler/Lowering";
import * as DataModel from "@thomasfosterau/effect-l10n/messageformat/DataModel";
import { formatToParts, type Part } from "@thomasfosterau/effect-l10n/messageformat/Formatter";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import * as Str from "effect/String";
import * as Schema from "effect/Schema";
import type { Options } from "../AppleTarget";
import { operandsOf, rulesOf, select } from "../internal/plurals";
import { type Dispatch, dispatchFor, type Resource } from "../internal/resources";
import { shareResources } from "../internal/shared";
import { digitsOptionsOf } from "../internal/swift";
import type { Selector, World } from "../internal/tree";
import { resolveSelector, type SwiftType, swiftType, type Value } from "../internal/values";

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

/** A parameter's value, as a test passes it. */
export type Input = string | number | boolean | Date | ReadonlyArray<string>;

/** Parameters by name. */
export type Inputs = R.ReadonlyRecord<string, Input>;

const toNumber = (value: Input): number =>
  value instanceof Date ? value.getTime() : Number(value);

/** A parameter as the Swift accessor's type would carry it, if it can. */
export const coerce = (value: Input, type: SwiftType): Option.Option<Input> =>
  Match.value(type).pipe(
    Match.when("[String]", () => (Arr.isArray(value) ? Option.some(value) : Option.none())),
    Match.when("String", () =>
      Option.some(value instanceof Date ? value.toString() : String(value)),
    ),
    Match.when("Date", () =>
      value instanceof Date
        ? Option.some(value)
        : Option.map(DateTime.make(P.isString(value) ? value : Number(value)), DateTime.toDate),
    ),
    Match.orElse(() => {
      const n = toNumber(value);
      return Number.isNaN(n) ? Option.none() : Option.some(type === "Int" ? Math.trunc(n) : n);
    }),
  );

/** The parameters each as its Swift type, leaving out any the type can't carry. */
export const coerceAll = (message: Lowering.Message, params: Inputs): Inputs =>
  R.getSomes(
    R.fromEntries(
      Arr.flatMap(message.params, (p) =>
        Option.toArray(
          Option.map(
            R.get(params, p.name),
            (value) => [p.name, coerce(value, swiftType(p))] as const,
          ),
        ),
      ),
    ),
  );

const numberOf = (value: Value, params: Inputs): number =>
  Match.valueTags(value, {
    Literal: ({ text }) => (Str.isEmpty(text.trim()) ? Number.NaN : Number(text)),
    Fallback: () => Number.NaN,
    Param: ({ name }) =>
      Option.match(R.get(params, name), { onNone: () => Number.NaN, onSome: toNumber }),
    Call: (call) => {
      const operand = Option.match(call.operand, {
        onNone: () => Number.NaN,
        onSome: (o) => numberOf(o, params),
      });
      const lit = (name: string) => {
        const o = call.options[name];
        return P.isTagged(o, "Literal") ? Number(o.value) : 0;
      };
      if (call.fn === "integer") return Math.trunc(operand);
      if (call.fn === "offset") return operand + lit("add") - lit("subtract");
      return operand;
    },
  });

const selectionOf = (value: Value, params: Inputs): number =>
  P.isTagged(value, "Call") && value.fn === "percent"
    ? Number((numberOf(value, params) * 100).toPrecision(15))
    : numberOf(value, params);

const stringOf = (value: Value, params: Inputs): string =>
  Match.valueTags(value, {
    Literal: ({ text }) => text,
    Fallback: () => "",
    Param: ({ name }) => Option.match(R.get(params, name), { onNone: () => "", onSome: String }),
    Call: (call) =>
      call.fn === "string"
        ? Option.match(call.operand, { onNone: () => "", onSome: (o) => stringOf(o, params) })
        : String(numberOf(value, params)),
  });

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

/** A resource's text in a locale, or in the first it inherits from that has it, as Foundation would format it. */
const lookup = (
  catalog: Catalog,
  key: string,
  locale: string,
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
              const category = new Intl.PluralRules(locale).select(countOf(n));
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

const textOf = (part: Part): string =>
  "source" in part ? `{${part.source}}` : "value" in part ? part.value : "";

/** What a resource's arguments format as, with the reference formatter. */
const argsOf = (
  resource: Resource,
  locale: string,
  params: Inputs,
  bidiIsolation: Options["bidiIsolation"],
) =>
  Effect.forEach(
    resource.args,
    (arg) =>
      Effect.map(
        formatToParts(
          new DataModel.PatternMessage({
            declarations: arg.declarations,
            pattern: [arg.expression],
          }),
          { locale, bidiIsolation, params },
        ),
        ({ value: parts }) =>
          Arr.join(
            // The string in the catalog has the placeholder's own isolates.
            Arr.map(
              Arr.filter(parts, (part) => part.type !== "bidiIsolation"),
              textOf,
            ),
            "",
          ),
      ),
    { concurrency: 1 },
  );

const decide = (
  selector: Selector,
  branches: ReadonlyArray<{ readonly world: World; readonly tree: Dispatch }>,
  value: Value,
  locale: string,
  params: Inputs,
): Effect.Effect<Dispatch, SimulationFailed> =>
  Effect.gen(function* () {
    if (selector.how === "string") {
      const text = stringOf(value, params).normalize("NFC");
      const found = Arr.findFirst(branches, (b) =>
        P.isTagged(b.world, "Equals") ? b.world.key === text : P.isTagged(b.world, "Rest"),
      );
      return yield* Effect.fromOption(found).pipe(
        Effect.map((b) => b.tree),
        Effect.mapError(() => new SimulationFailed({ details: `no branch for ${text}` })),
      );
    }
    const n = selectionOf(value, params);
    const plural = selector.how === "cardinal" || selector.how === "ordinal";
    // Foundation shows the digits as `Intl` does, in en_US_POSIX.
    const digits = new Intl.NumberFormat("en", digitsOptionsOf(selector)).format(n);
    const exact = Arr.findFirst(
      branches,
      (b) =>
        P.isTagged(b.world, "Equals") &&
        (plural && selector.digits ? b.world.key === digits : Number(b.world.key) === n),
    );
    if (Option.isSome(exact)) return exact.value.tree;
    const categories = Arr.filter(branches, (b) => P.isTagged(b.world, "Category"));
    if (plural && categories.length > 1) {
      const category = Option.match(operandsOf(digits), {
        onNone: () => "other",
        onSome: (o) =>
          select(rulesOf(locale, selector.how === "ordinal" ? "ordinal" : "cardinal"), o),
      });
      const found = Arr.findFirst(
        categories,
        (b) => P.isTagged(b.world, "Category") && b.world.category === category,
      );
      return yield* Effect.fromOption(found).pipe(
        Effect.map((b) => b.tree),
        Effect.mapError(
          () => new SimulationFailed({ details: `no branch for category ${category}` }),
        ),
      );
    }
    return yield* Effect.fromOption(
      Arr.last(Arr.filter(branches, (b) => !P.isTagged(b.world, "Equals"))),
    ).pipe(
      Effect.map((b) => b.tree),
      Effect.mapError(() => new SimulationFailed({ details: "no default branch" })),
    );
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
    const types = R.fromEntries(
      Arr.map(message.params, (p) => [p.name.normalize("NFC"), swiftType(p)] as const),
    );
    const names = R.keys(types);
    const nfcParams = R.mapKeys(params, (k) => k.normalize("NFC"));
    // Follows the accessor's decisions, keeping each selector's number.
    const walk = (
      dispatch: Dispatch,
      counts: R.ReadonlyRecord<string, number>,
    ): Effect.Effect<readonly [Resource, R.ReadonlyRecord<string, number>], SimulationFailed> =>
      Match.valueTags(dispatch, {
        Unit: ({ resource }) => Effect.succeed([resource, counts] as const),
        Branch: ({ selector, branches }) => {
          const value = resolveSelector(lowered.declarations, names, selector.name);
          return Effect.flatMap(decide(selector, branches, value, locale, nfcParams), (next) =>
            walk(next, R.set(counts, selector.name, selectionOf(value, nfcParams))),
          );
        },
      });
    const own = R.map(message.locales, (l) => dispatchFor(message, l, types, options));
    const shared = shownIn === undefined ? {} : shareResources(message, types, own);
    const dispatch = shared[locale]?.dispatch ?? dispatchFor(message, lowered, types, options);
    const [resource, counts] = yield* walk(dispatch, {});
    const args = yield* argsOf(resource, locale, params, options.bidiIsolation);
    const numbers =
      resource.counts !== undefined
        ? Arr.map(resource.counts, (value) => selectionOf(value, nfcParams))
        : P.isTagged(resource.body, "Plural")
          ? [
              counts[resource.body.selector.name] ??
                selectionOf(
                  resolveSelector(lowered.declarations, names, resource.body.selector.name),
                  nfcParams,
                ),
            ]
          : [];
    return yield* lookup(catalog, resource.key, shownIn ?? locale, args, numbers, ancestors);
  });
