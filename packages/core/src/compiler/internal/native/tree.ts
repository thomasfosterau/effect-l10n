// A message's selection in one locale as an accessor decision tree whose
// leaves are resource strings. Native resources select only by cardinal
// plural category on one number, so the first cardinal selector the target
// can hold stays in the resource and the accessor decides every other one,
// by partially evaluating the plan for each value the selector can take.
import type * as Lowering from "../../Lowering";
import * as Plan from "../../Plan";
import * as DataModel from "../../../messageformat/DataModel";
import * as PluralRules from "../../../messageformat/internal/pluralRules";
import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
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
   * which a platform's own plural rules don't read.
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
export type World = Data.TaggedEnum<{
  Equals: { readonly key: string };
  Category: { readonly category: string };
  Rest: object;
}>;
export const World = Data.taggedEnum<World>();

/** What a resource string holds: a pattern, or one per plural category. */
export type Body = Data.TaggedEnum<{
  Text: { readonly pattern: DataModel.Pattern };
  Plural: {
    readonly selector: Selector;
    readonly categories: ReadonlyArray<{
      readonly category: string;
      readonly pattern: DataModel.Pattern;
    }>;
  };
}>;
export const Body = Data.taggedEnum<Body>();

/** The accessor's decisions, down to resource strings. */
export type Tree = Data.TaggedEnum<{
  Unit: { readonly body: Body };
  Branch: {
    readonly selector: Selector;
    readonly branches: ReadonlyArray<{ readonly world: World; readonly tree: Tree }>;
  };
}>;
export const Tree = Data.taggedEnum<Tree>();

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
    Chain: (chain) => Array.flatMap(chain.plans, switches),
    Switch: (node) => [
      node,
      ...Array.flatMap(node.cases, (current) => switches(current.plan)),
      ...(node.otherwise === undefined ? [] : switches(node.otherwise)),
    ],
  });

/** A plan's selectors, in the order they first appear. */
const selectorsOf = (plan: Plan.Plan): ReadonlyArray<Selector> =>
  Array.dedupeWith(
    Array.map(switches(plan), (node): Selector => ({
      name: node.selector,
      fn: node.function,
      how: howOf(node),
      digits: false,
      options: {},
    })),
    (left, right) => left.name === right.name,
  );

/** The locale's plural categories of a type, in CLDR order. */
export const categoriesOf = (
  locale: string,
  type: "cardinal" | "ordinal",
): ReadonlyArray<string> => {
  const found = PluralRules.categories(locale, type);
  return Array.filter(cldr, (character) => Array.contains(found, character));
};

const keysOf = (plan: Plan.Plan, selector: string): ReadonlyArray<string> =>
  Array.dedupe(
    Array.flatMap(switches(plan), (state: Plan.Switch): ReadonlyArray<string> =>
      state.selector === selector
        ? Array.map(state.cases, (current) => current.key.normalize("NFC"))
        : [],
    ),
  );

/** The classes of values a selector can take, in the order the accessor tests them. */
const worldsOf = (plan: Plan.Plan, selector: Selector, locale: string): ReadonlyArray<World> => {
  const keys = keysOf(plan, selector.name);
  const equals = (ks: ReadonlyArray<string>) => Array.map(ks, (key) => World.Equals({ key }));
  const numbers = Array.filter(keys, (key) => numberKey.test(key));
  return Match.value(selector.how).pipe(
    Match.when("cardinal", (): ReadonlyArray<World> => [
      ...equals(numbers),
      ...Array.map(categoriesOf(locale, "cardinal"), (category) => World.Category({ category })),
    ]),
    Match.when("ordinal", (): ReadonlyArray<World> => [
      ...equals(numbers),
      ...Array.map(categoriesOf(locale, "ordinal"), (category) => World.Category({ category })),
    ]),
    Match.when("exact", (): ReadonlyArray<World> => [...equals(numbers), World.Rest()]),
    Match.when("string", (): ReadonlyArray<World> => [...equals(keys), World.Rest()]),
    Match.orElse((): ReadonlyArray<World> => [World.Rest()]),
  );
};

/** The keys a switch matches in a world, best first, as the reference ranks them. */
const matching = (
  node: Plan.Switch,
  selector: Selector,
  world: World,
  locale: string,
): ReadonlyArray<string> => {
  const keys = Array.map(node.cases, (current) => current.key.normalize("NFC"));
  const has = (key: string) => (Array.contains(keys, key) ? [key] : []);
  return World.$match(world, {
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
  const go = (part: Plan.Plan): Option.Option<Plan.Plan> =>
    Match.valueTags(part, {
      Leaf: (leaf) => Option.some<Plan.Plan>(leaf),
      Chain: (chain) => Plan.chainOf(Array.getSomes(Array.map(chain.plans, go))),
      Switch: (node): Option.Option<Plan.Plan> => {
        const otherwise = Option.flatMap(Option.fromUndefinedOr(node.otherwise), go);
        if (node.selector !== selector.name) {
          const cases = Array.getSomes(
            Array.map(node.cases, (current) =>
              Option.map(go(current.plan), (sub) => new Plan.Case({ key: current.key, plan: sub })),
            ),
          );
          return Option.some(
            new Plan.Switch({
              selector: node.selector,
              function: node.function,
              kind: node.kind,
              at: node.at,
              cases,
              ...Option.match(otherwise, {
                onNone: () => ({}),
                onSome: (options) => ({ otherwise: options }),
              }),
            }),
          );
        }
        const chosen = Array.getSomes(
          Array.map(matching(node, selector, world, locale), (key) =>
            Option.flatMap(
              Array.findFirst(node.cases, (current) => current.key.normalize("NFC") === key),
              (current) => go(current.plan),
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
    onSome: (part) => Option.getOrElse(Array.head(Plan.leaves(part)), () => []),
  });

const encodePattern = Schema.encodeSync(
  Schema.fromJsonString(Schema.toCodecJson(DataModel.Pattern)),
);

/** A tree as a string, for telling equal subtrees apart. */
const fingerprint = (tree: Tree): string =>
  Tree.$match(tree, {
    Unit: ({ body }) =>
      Body.$match(body, {
        Text: ({ pattern }) => `T${encodePattern(pattern)}`,
        Plural: ({ selector, categories }) =>
          `P${selector.name}(${Array.join(
            Array.map(
              categories,
              (category) => `${category.category}=${encodePattern(category.pattern)}`,
            ),
            ",",
          )})`,
      }),
    Branch: ({ selector, branches }) =>
      `B${selector.name}(${Array.join(
        Array.map(
          branches,
          ({ world, tree: sub }) =>
            `${World.$match(world, {
              Equals: ({ key }) => `=${key}`,
              Category: ({ category }) => `:${category}`,
              Rest: () => "*",
            })}->${fingerprint(sub)}`,
        ),
        ",",
      )})`,
  });

const allSame = (trees: ReadonlyArray<Tree>): boolean =>
  Option.match(Array.head(trees), {
    onNone: () => true,
    onSome: (first) => Array.every(trees, (tree) => fingerprint(tree) === fingerprint(first)),
  });

/** The resource string for a plan without selectors. */
const text = (plan: Option.Option<Plan.Plan>): Tree =>
  Tree.Unit({ body: Body.Text({ pattern: patternOf(plan) }) });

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
  if (Array.isReadonlyArrayEmpty(keysOf(whole, selector.name))) return text(plan);
  const categories = Array.flatMap(worlds, (world) =>
    World.$is("Category")(world)
      ? [
          {
            category: world.category,
            pattern: patternOf(specialize(whole, selector, world, locale)),
          },
        ]
      : [],
  );
  const first = Array.head(categories);
  const plural: Tree = Array.every(categories, (category) =>
    Option.exists(
      first,
      (field) => encodePattern(field.pattern) === encodePattern(category.pattern),
    ),
  )
    ? Tree.Unit({
        body: Body.Text({
          pattern: Option.getOrElse(
            Option.map(first, (field) => field.pattern),
            (): DataModel.Pattern => [],
          ),
        }),
      })
    : Tree.Unit({ body: Body.Plural({ selector, categories }) });
  const exact = Array.filter(worlds, World.$is("Equals"));
  if (Array.isReadonlyArrayEmpty(exact)) return plural;
  return Tree.Branch({
    selector,
    branches: [
      ...Array.map(exact, (world) => ({
        world,
        tree: text(specialize(whole, selector, world, locale)),
      })),
      { world: World.Rest(), tree: plural },
    ],
  });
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
  const branches = Array.map(worldsOf(plan.value, selector, locale), (world) => ({
    world,
    tree: build(specialize(plan.value, selector, world, locale), rest, resource, locale),
  }));
  const trees = Array.map(branches, (branch) => branch.tree);
  if (Array.isReadonlyArrayEmpty(branches) || allSame(trees)) {
    return Option.getOrElse(Array.head(trees), () => unitFor(plan, resource, locale));
  }
  return Tree.Branch({ selector, branches });
};

/**
 * A lowered message's tree for one locale's text, with the plural categories
 * of `locale`, which the text formats in. `holds` says whether the target's
 * resources can hold a cardinal selector.
 */
export const treeOf = (
  lowered: Lowering.Lowered,
  infoOf: (name: string) => SelectorInfo,
  holds: (selector: Selector) => boolean,
  locale: string,
): Tree => {
  const selectors = Array.map(selectorsOf(lowered.plan), (selector): Selector => {
    const info = infoOf(selector.name);
    return {
      ...selector,
      how: info.selects ? selector.how : "unknown",
      digits: info.digits,
      options: info.options,
    };
  });
  const resource = Array.findFirst(
    selectors,
    (selector) => selector.how === "cardinal" && holds(selector),
  );
  const accessor = Array.filter(selectors, (selector) =>
    Option.match(resource, {
      onNone: () => true,
      onSome: (result) => result.name !== selector.name,
    }),
  );
  return build(Option.some(lowered.plan), accessor, resource, locale);
};

/** A world's part of a resource key; a key that is a literal `*` is quoted. */
export const segmentOf = (selector: Selector, world: World): string =>
  World.$match(world, {
    Equals: (equals) => `${selector.name}=${equals.key === "*" ? "|*|" : equals.key}`,
    Category: (category) => `${selector.name}:${category.category}`,
    Rest: () => `${selector.name}=*`,
  });
