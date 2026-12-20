// A message's selection in one locale as an accessor decision tree whose
// leaves are resource strings. Apple resources select only by cardinal
// plural category on one number, so the first cardinal selector whose options set no fraction digits stays in
// the resource and the accessor decides every other selector, by
// partially evaluating the plan for each value the selector can take.
import type * as Lowering from "@thomasfosterau/effect-l10n/compiler/Lowering";
import * as Plan from "@thomasfosterau/effect-l10n/compiler/Plan";
import * as DataModel from "@thomasfosterau/effect-l10n/messageformat/DataModel";
import * as PluralRules from "@thomasfosterau/effect-l10n/messageformat/internal/pluralRules";
import * as Arr from "effect/Array";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as Schema from "effect/Schema";

/** How the accessor tells a selector's values apart. */
export type How = "cardinal" | "ordinal" | "exact" | "string" | "unknown";

/** A selector of a message. */
export interface Selector {
  readonly name: string;
  readonly fn: string;
  readonly how: How;
  /**
   * Whether its plural category depends on the fraction digits it shows,
   * which Apple's plural rules don't read, so the accessor decides it.
   */
  readonly digits: boolean;
  /** The number options its plural rules read, as the reference passes them. */
  readonly options: Intl.NumberFormatOptions;
}

/** What the accessor knows of a selector from its value. */
export interface SelectorInfo {
  readonly selects: boolean;
  readonly digits: boolean;
  readonly options: Intl.NumberFormatOptions;
}

/** A class of values a selector can take. */
export type World =
  | { readonly _tag: "Equals"; readonly key: string }
  | { readonly _tag: "Category"; readonly category: string }
  | { readonly _tag: "Rest" };

/** What a resource string holds: a pattern, or one per plural category. */
export type Body =
  | { readonly _tag: "Text"; readonly pattern: DataModel.Pattern }
  | {
      readonly _tag: "Plural";
      readonly selector: Selector;
      readonly categories: ReadonlyArray<{
        readonly category: string;
        readonly pattern: DataModel.Pattern;
      }>;
    };

/** The accessor's decisions, down to resource strings. */
export type Tree =
  | { readonly _tag: "Unit"; readonly body: Body }
  | {
      readonly _tag: "Branch";
      readonly selector: Selector;
      readonly branches: ReadonlyArray<{ readonly world: World; readonly tree: Tree }>;
    };

const cldr: ReadonlyArray<string> = ["zero", "one", "two", "few", "many", "other"];
const numberKey = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][-+]?\d+)?$/;

const howOf = (node: Plan.Switch): How =>
  Match.value(node.kind).pipe(
    Match.when("plural", (): How => "cardinal"),
    Match.when("ordinal", (): How => "ordinal"),
    Match.when("exact", (): How => "exact"),
    Match.orElse((): How => (node.function === "string" ? "string" : "unknown")),
  );

const switches = (plan: Plan.Plan): ReadonlyArray<Plan.Switch> =>
  Match.valueTags(plan, {
    Leaf: () => [],
    Chain: (chain) => Arr.flatMap(chain.plans, switches),
    Switch: (node) => [
      node,
      ...Arr.flatMap(node.cases, (c) => switches(c.plan)),
      ...(node.otherwise === undefined ? [] : switches(node.otherwise)),
    ],
  });

/** A plan's selectors, in the order they first appear. */
const selectorsOf = (plan: Plan.Plan): ReadonlyArray<Selector> =>
  Arr.dedupeWith(
    Arr.map(switches(plan), (node): Selector => ({
      name: node.selector,
      fn: node.function,
      how: howOf(node),
      digits: false,
      options: {},
    })),
    (a, b) => a.name === b.name,
  );

/** The locale's plural categories of a type, in CLDR order. */
const categoriesOf = (locale: string, type: "cardinal" | "ordinal"): ReadonlyArray<string> => {
  const found = PluralRules.categories(locale, type);
  return Arr.filter(cldr, (c) => Arr.contains(found, c));
};

const keysOf = (plan: Plan.Plan, selector: string): ReadonlyArray<string> =>
  Arr.dedupe(
    Arr.flatMap(switches(plan), (s: Plan.Switch): ReadonlyArray<string> =>
      s.selector === selector ? Arr.map(s.cases, (c) => c.key.normalize("NFC")) : [],
    ),
  );

/** The classes of values a selector can take, in the order the accessor tests them. */
const worldsOf = (plan: Plan.Plan, selector: Selector, locale: string): ReadonlyArray<World> => {
  const keys = keysOf(plan, selector.name);
  const equals = (ks: ReadonlyArray<string>) =>
    Arr.map(ks, (key): World => ({ _tag: "Equals", key }));
  const numbers = Arr.filter(keys, (k) => numberKey.test(k));
  return Match.value(selector.how).pipe(
    Match.when("cardinal", (): ReadonlyArray<World> => [
      ...equals(numbers),
      ...Arr.map(categoriesOf(locale, "cardinal"), (category): World => ({
        _tag: "Category",
        category,
      })),
    ]),
    Match.when("ordinal", (): ReadonlyArray<World> => [
      ...equals(numbers),
      ...Arr.map(categoriesOf(locale, "ordinal"), (category): World => ({
        _tag: "Category",
        category,
      })),
    ]),
    Match.when("exact", (): ReadonlyArray<World> => [...equals(numbers), { _tag: "Rest" }]),
    Match.when("string", (): ReadonlyArray<World> => [...equals(keys), { _tag: "Rest" }]),
    Match.orElse((): ReadonlyArray<World> => [{ _tag: "Rest" }]),
  );
};

/** The keys a switch matches in a world, best first, as the reference ranks them. */
const matching = (
  node: Plan.Switch,
  selector: Selector,
  world: World,
  locale: string,
): ReadonlyArray<string> => {
  const keys = Arr.map(node.cases, (c) => c.key.normalize("NFC"));
  const has = (key: string) => (Arr.contains(keys, key) ? [key] : []);
  return Match.valueTags(world, {
    Rest: () => [],
    Category: ({ category }) => has(category),
    Equals: ({ key }) => {
      if (selector.how !== "cardinal" && selector.how !== "ordinal") return has(key);
      // A value matches a key when it shows the same digits, so it has the key's category.
      const category = PluralRules.rules(locale, {
        ...selector.options,
        type: selector.how === "ordinal" ? "ordinal" : "cardinal",
      }).select(Number(key));
      return [...has(key), ...has(category)];
    },
  });
};

/** The plan with every switch on `selector` decided for values in `world`. */
const specialize = (
  plan: Plan.Plan,
  selector: Selector,
  world: World,
  locale: string,
): Option.Option<Plan.Plan> => {
  const go = (p: Plan.Plan): Option.Option<Plan.Plan> =>
    Match.valueTags(p, {
      Leaf: (leaf) => Option.some<Plan.Plan>(leaf),
      Chain: (chain) => Plan.chainOf(Arr.getSomes(Arr.map(chain.plans, go))),
      Switch: (node): Option.Option<Plan.Plan> => {
        const otherwise = Option.flatMap(Option.fromUndefinedOr(node.otherwise), go);
        if (node.selector !== selector.name) {
          const cases = Arr.getSomes(
            Arr.map(node.cases, (c) =>
              Option.map(go(c.plan), (sub) => new Plan.Case({ key: c.key, plan: sub })),
            ),
          );
          return Option.some(
            new Plan.Switch({
              selector: node.selector,
              function: node.function,
              kind: node.kind,
              at: node.at,
              cases,
              ...Option.match(otherwise, { onNone: () => ({}), onSome: (o) => ({ otherwise: o }) }),
            }),
          );
        }
        const chosen = Arr.getSomes(
          Arr.map(matching(node, selector, world, locale), (key) =>
            Option.flatMap(
              Arr.findFirst(node.cases, (c) => c.key.normalize("NFC") === key),
              (c) => go(c.plan),
            ),
          ),
        );
        return Plan.chainOf([...chosen, ...Option.toArray(otherwise)]);
      },
    });
  return go(plan);
};

/** The pattern a plan without selectors gives: its first leaf. */
const patternOf = (plan: Option.Option<Plan.Plan>): DataModel.Pattern =>
  Option.match(plan, {
    onNone: () => [],
    onSome: (p) => Option.getOrElse(Arr.head(Plan.leaves(p)), () => []),
  });

const encodePattern = Schema.encodeSync(
  Schema.fromJsonString(Schema.toCodecJson(DataModel.Pattern)),
);

/** A tree as a string, for telling equal subtrees apart. */
const fingerprint = (tree: Tree): string =>
  Match.valueTags(tree, {
    Unit: ({ body }) =>
      Match.valueTags(body, {
        Text: ({ pattern }) => `T${encodePattern(pattern)}`,
        Plural: ({ selector, categories }) =>
          `P${selector.name}(${Arr.join(
            Arr.map(categories, (c) => `${c.category}=${encodePattern(c.pattern)}`),
            ",",
          )})`,
      }),
    Branch: ({ selector, branches }) =>
      `B${selector.name}(${Arr.join(
        Arr.map(
          branches,
          ({ world, tree: sub }) =>
            `${Match.valueTags(world, {
              Equals: ({ key }) => `=${key}`,
              Category: ({ category }) => `:${category}`,
              Rest: () => "*",
            })}->${fingerprint(sub)}`,
        ),
        ",",
      )})`,
  });

const allSame = (trees: ReadonlyArray<Tree>): boolean =>
  Arr.every(trees, (t) => fingerprint(t) === fingerprint(trees[0] ?? t));

/** The resource string for a plan without selectors. */
const text = (plan: Option.Option<Plan.Plan>): Tree => ({
  _tag: "Unit",
  body: { _tag: "Text", pattern: patternOf(plan) },
});

/** The resource string for a plan whose only selector left is `resource`. */
const unitFor = (
  plan: Option.Option<Plan.Plan>,
  resource: Option.Option<Selector>,
  locale: string,
): Tree => {
  if (Option.isNone(resource) || Option.isNone(plan)) return text(plan);
  const selector = resource.value;
  const whole = plan.value;
  const worlds = worldsOf(whole, selector, locale);
  if (Arr.isReadonlyArrayEmpty(keysOf(whole, selector.name))) return text(plan);
  const categories = Arr.flatMap(worlds, (w) =>
    P.isTagged(w, "Category")
      ? [{ category: w.category, pattern: patternOf(specialize(whole, selector, w, locale)) }]
      : [],
  );
  const plural: Tree = Arr.every(
    categories,
    (c) => encodePattern(c.pattern) === encodePattern(categories[0]?.pattern ?? []),
  )
    ? { _tag: "Unit", body: { _tag: "Text", pattern: categories[0]?.pattern ?? [] } }
    : { _tag: "Unit", body: { _tag: "Plural", selector, categories } };
  const exact = Arr.filter(worlds, (w) => P.isTagged(w, "Equals"));
  if (Arr.isReadonlyArrayEmpty(exact)) return plural;
  return {
    _tag: "Branch",
    selector,
    branches: [
      ...Arr.map(exact, (world) => ({
        world,
        tree: text(specialize(whole, selector, world, locale)),
      })),
      { world: { _tag: "Rest" }, tree: plural },
    ],
  };
};

const build = (
  plan: Option.Option<Plan.Plan>,
  remaining: ReadonlyArray<Selector>,
  resource: Option.Option<Selector>,
  locale: string,
): Tree => {
  if (Option.isNone(plan)) return unitFor(plan, resource, locale);
  const [selector, ...rest] = remaining;
  if (selector === undefined) return unitFor(plan, resource, locale);
  const branches = Arr.map(worldsOf(plan.value, selector, locale), (world) => ({
    world,
    tree: build(specialize(plan.value, selector, world, locale), rest, resource, locale),
  }));
  const trees = Arr.map(branches, (b) => b.tree);
  if (Arr.isReadonlyArrayEmpty(branches) || allSame(trees)) {
    return Option.getOrElse(Arr.head(trees), () => unitFor(plan, resource, locale));
  }
  return { _tag: "Branch", selector, branches };
};

/** A lowered message's tree in one locale. */
export const treeOf = (lowered: Lowering.Lowered, infoOf: (name: string) => SelectorInfo): Tree => {
  const selectors = Arr.map(selectorsOf(lowered.plan), (s): Selector => {
    const info = infoOf(s.name);
    return {
      ...s,
      how: info.selects ? s.how : "unknown",
      digits: info.digits,
      options: info.options,
    };
  });
  const resource = Arr.findFirst(selectors, (s) => s.how === "cardinal" && !s.digits);
  const accessor = Arr.filter(selectors, (s) =>
    Option.match(resource, {
      onNone: () => true,
      onSome: (r) => r.name !== s.name,
    }),
  );
  return build(Option.some(lowered.plan), accessor, resource, lowered.locale);
};

/** A world's part of a resource key. */
export const segmentOf = (selector: Selector, world: World): string =>
  Match.valueTags(world, {
    Equals: (w) => `${selector.name}=${w.key}`,
    Category: (w) => `${selector.name}:${w.category}`,
    Rest: () => `${selector.name}=*`,
  });
