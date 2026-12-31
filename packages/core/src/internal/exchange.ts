// Takes a message apart into the texts a translator works on, and puts the
// translation back together.
import * as Array from "effect/Array";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Result from "effect/Result";
import * as String from "effect/String";
import type { Case, Note, Progress, Unit } from "../Exchange";
import * as DataModel from "../messageformat/DataModel";
import * as PluralRules from "../messageformat/internal/pluralRules";
import { parseResult } from "../messageformat/Parser";
import { serialize } from "../messageformat/Serializer";
import type { Source, Translation } from "../Translation";
import { pluralType, selectors } from "./selectors";

const isEmptyPattern = (pattern: DataModel.Pattern): boolean => Array.isReadonlyArrayEmpty(pattern);

type Keys = ReadonlyArray<DataModel.Key>;

/** A selector's variable, and the plural rules it selects with, if any. */
interface Selector {
  readonly name: string;
  readonly plural: Option.Option<Intl.PluralRuleType>;
}

const selectorsOf = (message: DataModel.Message): ReadonlyArray<Selector> =>
  Array.map(selectors(message), ([name, fn]) => ({
    name,
    plural: Option.flatMap(fn, pluralType),
  }));

const namesOf = (message: DataModel.Message): string =>
  Array.join(
    Array.map(selectorsOf(message), ({ name }) => name),
    " ",
  );

const literal = (value: string): DataModel.Key => new DataModel.Literal({ value });
const catchall = /* @__PURE__ */ new DataModel.CatchallKey({});

const isCatchall = (key: DataModel.Key): boolean => key.type === "*";

/** The keys of each of a message's variants; no keys at all for one without variants. */
const keysOf = (message: DataModel.Message): ReadonlyArray<Keys> =>
  message.type === "select" ? Array.map(message.variants, ({ keys }) => keys) : [[]];

// A key in an ID, reversibly: `*` is `other`, as every tool calls it, a
// literal `other` is `other_`, and a character an ID can't have is its code
// point in hexadecimal, between underscores.
const keyId = (key: DataModel.Key): string => {
  if (key.type === "*") return "other";
  if (key.value === "other") return "other_";
  return key.value === ""
    ? "_"
    : key.value.replaceAll(/[^A-Za-z0-9-]/gu, (char) => `_${char.codePointAt(0)?.toString(16)}_`);
};

const keyOf = (id: string): DataModel.Key => {
  if (id === "other") return catchall;
  if (id === "other_") return literal("other");
  return literal(
    id === "_"
      ? ""
      : id.replaceAll(/_([0-9a-f]{1,6})_/g, (_, hex: string) =>
          globalThis.String.fromCodePoint(Number.parseInt(hex, 16)),
        ),
  );
};

/** The ID of a variant's case; `other` for a message without variants. */
const idOf = (keys: Keys): string =>
  Array.match(keys, {
    onEmpty: () => "other",
    onNonEmpty: (some) => Array.join(Array.map(some, keyId), "."),
  });

const categoryOrder: ReadonlyArray<string> = ["zero", "one", "two", "few", "many", "other"];

/** The keys the target language needs in place of one of the source's. */
const inLocale = (key: DataModel.Key, selector: Option.Option<Selector>, locale: string): Keys =>
  Option.match(
    Option.flatMap(selector, ({ plural }) => plural),
    {
      onNone: () => [key],
      onSome: (type) => {
        const categories = Array.filter(
          PluralRules.categories(locale, type),
          (category) => category !== "other",
        );
        if (key.type === "*") return [...Array.map(categories, literal), key];
        const isForeign =
          key.value !== "other" &&
          Array.contains(categoryOrder, key.value) &&
          !Array.contains(categories, key.value);
        return isForeign ? [] : [key];
      },
    },
  );

/** Exact numbers first, then plural categories, then other keys as they come, then `*`. */
const keyRank = (key: DataModel.Key): readonly [number, number] => {
  if (key.type === "*") return [3, 0];
  const category = Array.findFirstIndex(categoryOrder, (name) => name === key.value);
  if (Option.isSome(category)) return [1, category.value];
  const number = Number(key.value);
  return String.isNonEmpty(key.value) && Number.isFinite(number) ? [0, number] : [2, 0];
};

const byKeys: Order.Order<Keys> = Order.mapInput(
  Order.Array(Order.Tuple([Order.Number, Order.Number])),
  (keys: Keys) => Array.map(keys, keyRank),
);

const uniqueKeys = (all: ReadonlyArray<Keys>): ReadonlyArray<Keys> =>
  Array.dedupeWith(all, (first, second) => idOf(first) === idOf(second));

const noKeys: ReadonlyArray<Keys> = [[]];

/** Every variant the target language needs, from the ones there are. */
const expanded = (
  variants: ReadonlyArray<Keys>,
  over: ReadonlyArray<Selector>,
  locale: string,
): ReadonlyArray<Keys> =>
  Array.sort(
    uniqueKeys(
      Array.flatMap(variants, (keys) =>
        Array.reduce(keys, noKeys, (partial, key, position) =>
          Array.flatMap(partial, (before) =>
            Array.map(inLocale(key, Array.get(over, position), locale), (next) => [
              ...before,
              next,
            ]),
          ),
        ),
      ),
    ),
    byKeys,
  );

/**
 * The cases to translate. A translation's own variants keep their order, so
 * that putting it back together gives the same message, with any it lacks
 * before its last.
 */
const casesOf = (
  source: DataModel.Message,
  structure: DataModel.Message,
  locale: string,
): ReadonlyArray<Keys> => {
  const from = namesOf(source) === namesOf(structure) ? source : structure;
  const needed = expanded(keysOf(from), selectorsOf(structure), locale);
  if (structure === source) return needed;
  const own = keysOf(structure);
  const ownIds = Array.map(own, idOf);
  const missing = Array.filter(needed, (keys) => !Array.contains(ownIds, idOf(keys)));
  const [before, last] = Option.exists(Array.last(own), Array.every(isCatchall))
    ? Array.splitAt(own, own.length - 1)
    : [own, []];
  return [...before, ...missing, ...last];
};

/** The variant of `message` that best covers `keys`, which select on `names`. */
const covering = (
  message: DataModel.Message,
  names: ReadonlyArray<Selector>,
  keys: Keys,
): DataModel.Pattern => {
  if (message.type === "message") return message.pattern;
  const wanted = Array.map(message.selectors, (selector) =>
    Option.flatMap(
      Array.findFirstIndex(names, ({ name }) => name === selector.name),
      (position) => Array.get(keys, position),
    ),
  );
  const isCovering = (variant: DataModel.Variant): boolean =>
    Array.every(
      variant.keys,
      (key, position) =>
        isCatchall(key) ||
        Option.exists(
          Option.flatten(Array.get(wanted, position)),
          (want) => idOf([want]) === idOf([key]),
        ),
    );
  // Fewer catch-alls, and earlier selectors first, as MessageFormat 2 selects.
  const specificity = Order.mapInput(Order.String, (variant: DataModel.Variant) =>
    Array.join(
      Array.map(variant.keys, (key) => (isCatchall(key) ? "1" : "0")),
      "",
    ),
  );
  return Option.match(
    Array.head(Array.sort(Array.filter(message.variants, isCovering), specificity)),
    { onNone: () => [], onSome: ({ value }) => value },
  );
};

const exactly = (message: DataModel.Message, keys: Keys): Option.Option<DataModel.Pattern> =>
  message.type === "message"
    ? Option.some(message.pattern)
    : Option.map(
        Array.findFirst(message.variants, (variant) => idOf(variant.keys) === idOf(keys)),
        ({ value }) => value,
      );

/** The first few numbers a locale puts in a plural category, whole ones if it has any. */
const examples = (
  locale: string,
  type: Intl.PluralRuleType,
  category: string,
  exact: ReadonlyArray<string>,
): string => {
  const rules = PluralRules.rules(locale, { type });
  const within = (numbers: ReadonlyArray<number>) =>
    Array.filter(
      numbers,
      (number) => rules.select(number) === category && !Array.contains(exact, `${number}`),
    );
  const whole = within(Array.range(0, 200));
  const found = Array.map(
    Array.isReadonlyArrayEmpty(whole) ? within([0.5, 1.5, 1_000_000]) : whole,
    globalThis.String,
  );
  return Array.join([...Array.take(found, 4), ...(found.length > 4 ? ["…"] : [])], ", ");
};

const describeKey = (
  { name, plural }: Selector,
  key: DataModel.Key,
  exact: ReadonlyArray<string>,
  locale: string,
): string => {
  const category = key.type === "*" ? "other" : key.value;
  const like = Option.match(
    Option.filter(plural, () => Array.contains(categoryOrder, category)),
    { onNone: () => "", onSome: (type) => examples(locale, type, category, exact) },
  );
  return key.type === "*"
    ? `any other $${name}${like === "" ? "" : `, such as ${like}`}`
    : `$${name} is ${like === "" ? key.value : like}`;
};

const describeCases = (
  over: ReadonlyArray<Selector>,
  all: ReadonlyArray<Keys>,
  locale: string,
): string => {
  const literals = Array.flatMap(
    all,
    Array.map((key) => (key.type === "*" ? "" : key.value)),
  );
  return Array.join(
    Array.map(
      all,
      (keys) =>
        `${idOf(keys)}: ${Array.join(
          Array.zipWith(over, keys, (selector, key) =>
            describeKey(selector, key, literals, locale),
          ),
          "; ",
        )}`,
    ),
    "\n",
  );
};

/**
 * A message without its texts. Variants that are empty on purpose stay, so
 * that a case without a translation can be told from one of those, and its
 * last variant has a text unless it is one.
 */
const structureOf = (message: DataModel.Message): string => {
  if (message.type === "message") {
    return serialize(
      new DataModel.PatternMessage({ declarations: message.declarations, pattern: [] }),
    );
  }
  const empty = Array.filter(message.variants, ({ value }) => isEmptyPattern(value));
  const last = new DataModel.Variant({
    keys: Array.map(message.selectors, () => catchall),
    value: ["…"],
  });
  return serialize(
    new DataModel.SelectMessage({
      declarations: message.declarations,
      selectors: message.selectors,
      variants:
        Array.isReadonlyArrayNonEmpty(empty) &&
        Array.some(empty, ({ keys }) => Array.every(keys, isCatchall))
          ? empty
          : Array.append(empty, last),
    }),
  );
};

/** What a translator is given about a message. */
export interface Given {
  readonly source: Source;
  readonly description: Option.Option<string>;
  readonly locale: string;
  readonly translation: Option.Option<Translation>;
  readonly isStale: boolean;
  /** For a locale that holds only what differs: the text it shows without its own. */
  readonly inherited: Option.Option<string>;
}

const note = (category: string, text: Option.Option<string>): Option.Option<Note> =>
  Option.map(text, (value) => ({ category, text: value }));

/** Takes a message and its translation apart. */
export const split = (given: Given): Unit => {
  const { source, locale, isStale } = given;
  // A stale translation that selects on something else can't be lined up with
  // the source, so its text is a note and the translator starts afresh.
  const [fitting, outgrown] = Option.match(given.translation, {
    onNone: () => [Option.none<Translation>(), Option.none<Translation>()] as const,
    onSome: (translation) =>
      isStale && namesOf(translation.message) !== namesOf(source.message)
        ? [Option.none<Translation>(), Option.some(translation)]
        : [Option.some(translation), Option.none<Translation>()],
  });
  const structure = Option.match(fitting, {
    onNone: () => source.message,
    onSome: ({ message }) => message,
  });
  const over = selectorsOf(structure);
  const all = casesOf(source.message, structure, locale);
  const state = Option.filterMap(fitting, (translation) =>
    isStale || translation.state === "new" || translation.state === "stale"
      ? Result.failVoid
      : Result.succeed(translation.state),
  );
  return {
    id: source.id,
    source: source.source,
    structure: structureOf(structure),
    isStale,
    notes: Array.getSomes([
      note("description", given.description),
      note("context", Option.fromUndefinedOr(source.context)),
      note(
        "length",
        Option.map(
          Option.fromUndefinedOr(source.maxLength),
          (length) => `At most ${length} characters`,
        ),
      ),
      note(
        "cases",
        Option.liftPredicate(describeCases(over, all, locale), () =>
          Array.isReadonlyArrayNonEmpty(over),
        ),
      ),
      note(
        "inherited",
        Option.map(given.inherited, (text) => `Leave it empty to show: ${text}`),
      ),
      note(
        "stale",
        Option.liftPredicate(
          Option.match(outgrown, {
            onNone: () => "The source has changed since this was translated",
            onSome: (old) => `The source has changed since this was translated as: ${old.source}`,
          }),
          () => isStale,
        ),
      ),
    ]),
    cases: Array.map(all, (keys): Case => {
      const target = Option.flatMap(fitting, ({ message }) => exactly(message, keys));
      return {
        id: idOf(keys),
        source: covering(source.message, over, keys),
        target,
        state: Option.flatMap(target, () => state),
      };
    }),
  };
};

/** A translation put back together, and how far it has got, if the file says. */
export interface Joined {
  readonly message: DataModel.Message;
  readonly state: Option.Option<Progress>;
}

const progress: ReadonlyArray<Progress> = ["new", "translated", "reviewed", "final"];

/** The least advanced of the cases' states; none if one has none, unless another is `new`. */
const stateOf = (cases: ReadonlyArray<Case>): Option.Option<Progress> => {
  const states = Array.map(cases, ({ state }) => state);
  return Array.some(states, Option.contains<Progress>("new"))
    ? Option.some("new")
    : Option.flatMap(Option.all(states), (known) =>
        Array.findFirst(progress, (state) => Array.contains(known, state)),
      );
};

const variantOf = (
  one: Case,
  structure: DataModel.SelectMessage,
): Result.Result<Option.Option<DataModel.Variant>, string> => {
  const keys = Array.map(String.split(one.id, "."), keyOf);
  if (!Array.isReadonlyArrayNonEmpty(keys) || keys.length !== structure.selectors.length) {
    return Result.fail(`${one.id} isn't one of its cases`);
  }
  const text = Option.orElse(
    Option.filter(one.target, (target) => !isEmptyPattern(target)),
    () => Option.filter(exactly(structure, keys), isEmptyPattern),
  );
  return Result.succeed(Option.map(text, (value) => new DataModel.Variant({ keys, value })));
};

/**
 * Puts a translation back together: none if nothing in it is translated,
 * and what is wrong if it can't be.
 */
export const join = (unit: Unit): Result.Result<Option.Option<Joined>, string> => {
  const translated = Array.filter(unit.cases, ({ target }) =>
    Option.exists(target, (pattern) => !isEmptyPattern(pattern)),
  );
  if (Array.isReadonlyArrayEmpty(translated)) return Result.succeed(Option.none());
  return Result.gen(function* () {
    const structure = yield* Result.mapError(
      parseResult(unit.structure),
      () => "its structure has been changed",
    );
    // Some tools fill in the source text where there is no translation.
    const isCopy = Array.every(translated, ({ source, target }) =>
      Option.exists(target, (pattern) => Equal.equals(pattern, source)),
    );
    const state = Option.orElse(stateOf(translated), () =>
      Option.liftPredicate("new" as const, () => isCopy),
    );
    if (structure.type === "message") {
      const pattern = Array.flatMap(translated, ({ target }) => Option.getOrElse(target, () => []));
      return Option.some({
        message: new DataModel.PatternMessage({ declarations: structure.declarations, pattern }),
        state,
      });
    }
    const variants = Array.getSomes(
      yield* Result.all(Array.map(unit.cases, (one) => variantOf(one, structure))),
    );
    if (
      !Array.isReadonlyArrayNonEmpty(variants) ||
      !Array.some(variants, ({ keys }) => Array.every(keys, isCatchall))
    ) {
      const id = idOf(Array.map(structure.selectors, () => catchall));
      return yield* Result.fail(`it has no translation for ${id}, which every message needs`);
    }

    return Option.some({
      message: new DataModel.SelectMessage({
        declarations: structure.declarations,
        selectors: structure.selectors,
        variants,
      }),
      state,
    });
  });
};
