/**
 * Capability-aware lowering: rewrites each message's plan into what one
 * target can express. Selection a target's resources can't hold moves to
 * its accessors, plural selectors become one case per CLDR category,
 * unsupported functions are formatted ahead in the accessor, and markup is
 * kept or stripped. Every pass is pure and keeps the message's output.
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import * as Equal from "effect/Equal";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { optionalKey } from "../internal/optional";
import * as Struct from "effect/Struct";
import { type Diagnostic, report, type Overrides, UnsupportedFeature } from "../Diagnostic";
import { Locale } from "../Locale";
import * as DataModel from "../messageformat/DataModel";
import { functionOf } from "../messageformat/internal/declarations";
import * as PluralRules from "../messageformat/internal/pluralRules";
import * as Ir from "./Ir";
import * as Plan from "./Plan";

/**
 * What a target expresses natively.
 *
 * - `selectors`: which `.match` selectors its resources hold: `any`,
 *   `plural` (CLDR plural categories only, as Android's `<plurals>`), or
 *   `none`.
 * - `maxSelectors`: how many resource selectors may nest; unbounded if
 *   absent.
 * - `hasExactKeys`: whether its resources hold exact-number keys such as `=0`.
 * - `functions`: the functions it formats natively, or `all`.
 * - `markup`: whether it `keep`s markup or `strip`s it.
 * - `hasAccessors`: whether it generates accessor code, which takes whatever
 *   its resources can't hold. Without one, that is an `unsupported-feature`.
 *
 * @category models
 * @since 0.1.0
 */
export const Capabilities = Schema.Struct({
  selectors: Schema.Literals(["any", "plural", "none"]),
  maxSelectors: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  hasExactKeys: Schema.Boolean,
  functions: Schema.Union([Schema.Literal("all"), Schema.Array(Schema.String)]),
  markup: Schema.Literals(["keep", "strip"]),
  hasAccessors: Schema.Boolean,
});

/**
 * @category models
 * @since 0.1.0
 */
export type Capabilities = typeof Capabilities.Type;

/**
 * An expression the accessor formats and passes to the resource as the
 * string parameter `name`.
 *
 * @category models
 * @since 0.1.0
 */
export class Preformat extends Schema.Class<Preformat, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-l10n/compiler/Preformat",
)({ name: Schema.String, expression: DataModel.Expression }) {}

/**
 * A message in one locale, lowered for a target: its declarations, which
 * its selectors and preformatted expressions read, its plan and what the
 * accessor formats ahead.
 *
 * @category models
 * @since 0.1.0
 */
export class Lowered extends Schema.Class<Lowered, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-l10n/compiler/Lowered",
)({
  locale: Locale,
  from: Locale,
  declarations: Schema.Array(DataModel.Declaration),
  plan: Plan.Plan,
  preformat: Schema.Array(Preformat),
}) {}

/** A locale's language and script, `en-Latn`, the script the likely one if it names none. */
const languageAndScript = (locale: Locale): string => {
  const { language, script } = new Intl.Locale(locale).maximize();
  return `${language}-${script}`;
};

/**
 * The locale a message's text formats in: its plural categories, numbers,
 * dates and direction. A text that fell back to another language or script
 * formats in its own locale, so English shown in a French app has English
 * plurals. Within a language, the requested locale stays: `en-AU` text from
 * `en-001` has Australian dates.
 *
 * @category formatting
 * @since 0.3.0
 */
export const formatLocale = ({ locale, from }: Pick<Lowered, "locale" | "from">): Locale =>
  locale === from || languageAndScript(locale) === languageAndScript(from) ? locale : from;

/**
 * A message lowered for a target, in every locale.
 *
 * @category models
 * @since 0.1.0
 */
export class Message extends Schema.Class<Message, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-l10n/compiler/LoweredMessage",
)({
  ...Struct.omit(Ir.Message.fields, ["locales"]),
  locales: Schema.Record(Schema.String, Lowered),
}) {}

/**
 * A project lowered for one target: what the target emits from.
 *
 * @category models
 * @since 0.1.0
 */
export class Project extends Schema.Class<Project, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-l10n/compiler/LoweredProject",
)({
  target: Schema.String,
  sourceLocale: Locale,
  /** The time zone dates and times are in by default; the host's without one. */
  timeZone: Schema.optionalKey(Schema.String),
  locales: Schema.Array(Locale),
  /** Each locale's fallback chain, itself first and the source last. */
  fallbacks: Schema.Record(Schema.String, Schema.NonEmptyArray(Locale)),
  /**
   * The served regional variants and their parents, if any. A variant holds
   * only what differs from its chain, which may pass through a layer.
   *
   * @since 0.3.0
   */
  variants: Schema.optionalKey(Schema.Record(Schema.String, Locale)),
  messages: Schema.Array(Message),
}) {}

const cldrCategories: ReadonlyArray<string> = ["zero", "one", "two", "few", "many", "other"];

/** The locale's plural categories for a kind, in CLDR order. */
const categoriesOf = (locale: string, kind: Plan.Kind): ReadonlyArray<string> => {
  const found = PluralRules.categories(locale, kind === "ordinal" ? "ordinal" : "cardinal");
  return Array.filter(cldrCategories, (cldrCategory) => Array.contains(found, cldrCategory));
};

const withCases = (
  node: Plan.Switch,
  fields: Partial<Pick<Plan.Switch, "kind" | "at">>,
  cases: ReadonlyArray<Plan.Case>,
  otherwise: Option.Option<Plan.Plan>,
): Plan.Switch =>
  new Plan.Switch({
    selector: node.selector,
    function: node.function,
    kind: fields.kind ?? node.kind,
    at: fields.at ?? node.at,
    cases,
    ...Option.match(otherwise, { onNone: () => ({}), onSome: (plan) => ({ otherwise: plan }) }),
  });

/**
 * A plural `Switch` as a resource can hold it: one case per plural category
 * of `locale` (each falling through to `*`), after an `exact`-kind switch
 * for exact-number keys, if any. Categories the locale doesn't have are
 * unreachable and dropped.
 *
 * @category passes
 * @since 0.1.0
 */
export const expandCategories = (node: Plan.Switch, locale: string): Plan.Plan => {
  const otherwise = Option.fromUndefinedOr(node.otherwise);
  const exact = Array.filter(node.cases, (current) => !Array.contains(cldrCategories, current.key));
  const categories = Array.getSomes(
    Array.map(categoriesOf(locale, node.kind), (category) =>
      Option.map(
        Plan.chainOf([
          ...Option.toArray(
            Option.map(
              Array.findFirst(node.cases, (current) => current.key === category),
              (current) => current.plan,
            ),
          ),
          ...Option.toArray(otherwise),
        ]),
        (plan) => new Plan.Case({ key: category, plan }),
      ),
    ),
  );
  const byCategory = withCases(node, {}, categories, Option.none());
  return Array.isReadonlyArrayNonEmpty(exact)
    ? new Plan.Chain({
        plans: [withCases(node, { kind: "exact" }, exact, Option.none()), byCategory],
      })
    : byCategory;
};

const isPlural = (kind: Plan.Kind) => kind === "plural" || kind === "ordinal";

const place = (
  plan: Plan.Plan,
  locale: string,
  capabilities: Capabilities,
  depth: number,
): Plan.Plan =>
  Match.valueTags(plan, {
    Leaf: (leaf): Plan.Plan => leaf,
    Chain: (chain): Plan.Plan =>
      new Plan.Chain({
        plans: Array.map(chain.plans, (part) => place(part, locale, capabilities, depth)),
      }),
    Switch: (node): Plan.Plan => {
      const room = capabilities.maxSelectors === undefined || depth < capabilities.maxSelectors;
      const placed = (at: Plan.Placement, state: Plan.Switch): Plan.Switch => {
        const next = at === "resource" ? depth + 1 : depth;
        return withCases(
          state,
          { at },
          Array.map(
            state.cases,
            (current) =>
              new Plan.Case({
                key: current.key,
                plan: place(current.plan, locale, capabilities, next),
              }),
          ),
          Option.map(Option.fromUndefinedOr(state.otherwise), (options) =>
            place(options, locale, capabilities, next),
          ),
        );
      };
      if (capabilities.selectors === "any" && room) return placed("resource", node);
      if (capabilities.selectors !== "plural" || !room || !isPlural(node.kind)) {
        return placed("accessor", node);
      }
      const expanded = expandCategories(node, locale);
      return Match.valueTags(expanded, {
        Chain: (chain): Plan.Plan =>
          new Plan.Chain({
            plans: Array.map(chain.plans, (state) =>
              state instanceof Plan.Switch
                ? placed(
                    state.kind === "exact" && !capabilities.hasExactKeys ? "accessor" : "resource",
                    state,
                  )
                : state,
            ),
          }),
        Switch: (state): Plan.Plan => placed("resource", state),
        Leaf: (leaf): Plan.Plan => leaf,
      });
    },
  });

/**
 * Places every `Switch` of a plan: in the resource when the target's
 * resources can hold it, otherwise in the accessor. Plural switches on a
 * `plural`-only target are expanded with {@link expandCategories}.
 *
 * @category passes
 * @since 0.1.0
 */
export const placeSelectors = (
  plan: Plan.Plan,
  locale: string,
  capabilities: Capabilities,
): Plan.Plan => place(plan, locale, capabilities, 0);

const isExpression = (part: DataModel.Pattern[number]): part is DataModel.Expression =>
  !Predicate.isString(part) && part.type === "expression";

const functionName = (
  declarations: Pick<DataModel.Message, "declarations">,
  expression: DataModel.Expression,
): Option.Option<string> =>
  Option.map(
    Option.orElse(Option.fromUndefinedOr(expression.function), () =>
      expression instanceof DataModel.VariableExpression
        ? functionOf(declarations, expression.arg.name)
        : Option.none(),
    ),
    (fn) => fn.name,
  );

/** `_0`, `_1`, … skipping names the message already uses. */
const freshNames = (taken: ReadonlyArray<string>, count: number): ReadonlyArray<string> =>
  Array.take(
    Array.filter(
      Array.map(Array.range(0, count + taken.length), (index) => `_${index}`),
      (name) => !Array.contains(taken, name),
    ),
    count,
  );

/**
 * Replaces each placeholder whose function the target doesn't format with a
 * string parameter the accessor formats ahead.
 *
 * @category passes
 * @since 0.1.0
 */
export const preformat = (
  plan: Plan.Plan,
  message: Pick<DataModel.Message, "declarations">,
  taken: ReadonlyArray<string>,
  capabilities: Capabilities,
): readonly [Plan.Plan, ReadonlyArray<Preformat>] => {
  const supported = capabilities.functions;
  if (supported === "all") return [plan, []];
  const unsupported = (expression: DataModel.Expression) =>
    Option.exists(functionName(message, expression), (name) => !Array.contains(supported, name));
  const found = Array.dedupeWith(
    Array.filter(
      Array.flatMap(Plan.leaves(plan), (leaf) => Array.filter(leaf, isExpression)),
      unsupported,
    ),
    Equal.equals,
  );
  const names = freshNames(taken, found.length);
  const pre = Array.zipWith(
    names,
    found,
    (name, expression) => new Preformat({ name, expression }),
  );
  const rewritten = Plan.mapLeaves(plan, (pattern) =>
    Array.map(pattern, (part) =>
      isExpression(part)
        ? Option.match(
            Array.findFirst(pre, (value) => Equal.equals(value.expression, part)),
            {
              onNone: () => part,
              onSome: (value) =>
                new DataModel.VariableExpression({
                  arg: new DataModel.VariableRef({ name: value.name }),
                }),
            },
          )
        : part,
    ),
  );
  return [rewritten, pre];
};

/**
 * Removes markup from a plan's patterns.
 *
 * @category passes
 * @since 0.1.0
 */
export const stripMarkup = (plan: Plan.Plan): Plan.Plan =>
  Plan.mapLeaves(plan, (pattern) =>
    Array.filter(pattern, (part) => Predicate.isString(part) || part.type !== "markup"),
  );

const accessorSwitches = (plan: Plan.Plan): ReadonlyArray<Plan.Switch> =>
  Match.valueTags(plan, {
    Leaf: () => [],
    Chain: (chain) => Array.flatMap(chain.plans, accessorSwitches),
    Switch: (state) => [
      ...(state.at === "accessor" ? [state] : []),
      ...Array.flatMap(state.cases, (current) => accessorSwitches(current.plan)),
      ...(state.otherwise === undefined ? [] : accessorSwitches(state.otherwise)),
    ],
  });

/**
 * The target a project is lowered for.
 *
 * @category models
 * @since 0.1.0
 */
export interface TargetInfo {
  readonly name: string;
  readonly capabilities: Capabilities;
}

/**
 * Lowers one locale of a message: plans it, then places its selectors,
 * preformats and handles markup. Without an accessor, whatever needs one is
 * reported as `unsupported-feature`.
 *
 * @category lowering
 * @since 0.1.0
 */
export const lowerLocale = (
  message: Ir.Message,
  localized: Ir.LocaleMessage,
  target: TargetInfo,
  overrides: Overrides = {},
): readonly [Lowered, ReadonlyArray<Diagnostic>] => {
  const { capabilities } = target;
  const model = localized.message;
  const placed = placeSelectors(Plan.fromMessage(model), localized.locale, capabilities);
  const taken = [
    ...Array.map(message.params, (param) => param.name),
    ...Array.map(model.declarations, (declaration) => declaration.name),
  ];
  const [formatted, pre] = preformat(placed, model, taken, capabilities);
  const plan = capabilities.markup === "strip" ? stripMarkup(formatted) : formatted;
  const features = capabilities.hasAccessors
    ? []
    : [
        ...Array.map(
          accessorSwitches(plan),
          (accessorSwitch) =>
            `selection on $${accessorSwitch.selector}${accessorSwitch.function === "" ? "" : ` with :${accessorSwitch.function}`}`,
        ),
        ...Array.filterMap(pre, (part) =>
          Option.match(functionName(model, part.expression), {
            onNone: () => Result.failVoid,
            onSome: (name) => Result.succeed(`:${name} formatting`),
          }),
        ),
      ];
  const location = {
    messageId: message.id,
    locale: localized.locale,
    ...optionalKey("file", Option.fromUndefinedOr(message.file)),
  };
  const diagnostics = Array.getSomes(
    Array.map(Array.dedupe(features), (feature) =>
      report(
        overrides,
        "error",
        new UnsupportedFeature({ target: target.name, feature }),
        location,
      ),
    ),
  );
  return [
    new Lowered({
      locale: localized.locale,
      from: localized.from,
      declarations: model.declarations,
      plan,
      preformat: pre,
    }),
    diagnostics,
  ];
};

/**
 * Lowers a message in every locale.
 *
 * @category lowering
 * @since 0.1.0
 */
export const lowerMessage = (
  message: Ir.Message,
  target: TargetInfo,
  overrides: Overrides = {},
): readonly [Message, ReadonlyArray<Diagnostic>] => {
  const lowered = Record.map(message.locales, (localized) =>
    lowerLocale(message, localized, target, overrides),
  );
  return [
    new Message({
      ...Struct.omit(message, ["locales"]),
      locales: Record.map(lowered, ([item]) => item),
    }),
    Array.flatMap(Record.values(lowered), ([, diagnostics]) => diagnostics),
  ];
};

/**
 * Builds the lowered project from lowered messages, in the IR's order.
 *
 * @category lowering
 * @since 0.1.0
 */
export const project = (
  ir: Ir.Project,
  target: string,
  messages: ReadonlyArray<Message>,
): Project =>
  new Project({
    target,
    sourceLocale: ir.sourceLocale,
    ...optionalKey("timeZone", Option.fromUndefinedOr(ir.timeZone)),
    locales: ir.locales,
    fallbacks: ir.fallbacks,
    ...optionalKey("variants", Option.fromUndefinedOr(ir.variants)),
    messages,
  });
