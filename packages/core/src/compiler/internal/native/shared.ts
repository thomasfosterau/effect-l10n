// Resources that mean the same in every localization: each has every key any
// other has, and reads its arguments from the same positions, though the
// translations order theirs and decide their selectors differently.
import type * as Lowering from "../../Lowering";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import { type Arg, Dispatch, type Format, type Resource, ResourceBody } from "./dispatch";
import { keyOfValue, resourcesOf, typesOf } from "./resources";
import { segmentOf } from "./tree";
import { resolveSelector, type Value } from "./values";

/** A locale's decisions, and every resource its table needs. */
export interface Shared {
  readonly dispatch: Dispatch;
  readonly resources: ReadonlyArray<Resource>;
}

/** What every resource of a message is passed. */
interface Passed {
  readonly args: ReadonlyArray<Arg>;
  readonly counts: ReadonlyArray<Value>;
}

const indexIn = (values: ReadonlyArray<Value>, value: Value): number => {
  const key = keyOfValue(value);
  return Option.getOrElse(
    Array.findFirstIndex(values, (innerValue) => keyOfValue(innerValue) === key),
    () => values.length,
  );
};

const distinct = <A>(all: ReadonlyArray<A>, valueOf: (each: A) => Value): ReadonlyArray<A> =>
  Array.dedupeWith(all, (left, right) => keyOfValue(valueOf(left)) === keyOfValue(valueOf(right)));

/** The resource reading its arguments from where the whole message has them. */
const renumbered =
  ({ args, counts }: Passed, countOf: (name: string) => Value) =>
  (resource: Resource): Resource => {
    const values = Array.map(args, (arg) => arg.value);
    const positions = Array.map(resource.args, (arg) => indexIn(values, arg.value) + 1);
    const format = (segments: Format): Format =>
      Array.map(segments, (segment) =>
        Predicate.isString(segment) ? segment : { arg: positions[segment.arg - 1] ?? segment.arg },
      );
    return {
      key: resource.key,
      args,
      counts,
      body: ResourceBody.$match(resource.body, {
        Text: (body) => ResourceBody.Text({ format: format(body.format) }),
        Plural: ({ selector, categories }) =>
          ResourceBody.Plural({
            selector,
            countArg: args.length + indexIn(counts, countOf(selector.name)) + 1,
            categories: Array.map(categories, (category) => ({
              category: category.category,
              format: format(category.format),
            })),
          }),
      }),
    };
  };

const mapResources = (dispatch: Dispatch, transform: (resource: Resource) => Resource): Dispatch =>
  Dispatch.$match(dispatch, {
    Unit: ({ resource }) => Dispatch.Unit({ resource: transform(resource) }),
    Branch: ({ selector, branches }) =>
      Dispatch.Branch({
        selector,
        branches: Array.map(branches, ({ world, tree }) => ({
          world,
          tree: mapResources(tree, transform),
        })),
      }),
  });

/** The decisions that lead to each resource. */
interface Reached {
  readonly key: string;
  readonly path: ReadonlyArray<string>;
}

const reached = (dispatch: Dispatch, path: ReadonlyArray<string> = []): ReadonlyArray<Reached> =>
  Dispatch.$match(dispatch, {
    Unit: ({ resource }) => [{ key: resource.key, path }],
    Branch: ({ selector, branches }) =>
      Array.flatMap(branches, ({ world, tree }) =>
        reached(tree, [...path, segmentOf(selector, world)]),
      ),
  });

/** The resource for decisions made in another locale: a selector they leave open takes its default. */
const follow = (dispatch: Dispatch, path: ReadonlyArray<string>): Option.Option<Resource> =>
  Dispatch.$match(dispatch, {
    Unit: ({ resource }) => Option.some(resource),
    Branch: ({ selector, branches }) =>
      Option.flatMap(
        Option.orElse(
          Array.findFirst(branches, ({ world }) =>
            Array.contains(path, segmentOf(selector, world)),
          ),
          () => Array.last(branches),
        ),
        ({ tree }) => follow(tree, path),
      ),
  });

/**
 * A message's dispatches with the same arguments in the same order in every
 * locale, and a resource in each locale for every key another one has.
 */
export const shareResources = (
  message: Lowering.Message,
  dispatches: Record.ReadonlyRecord<string, Dispatch>,
): Record.ReadonlyRecord<string, Shared> => {
  const types = typesOf(message);
  const countOf = (locale: string) => (name: string) =>
    resolveSelector(message.locales[locale]?.declarations ?? [], Record.keys(types), name);
  const all = Array.flatMap(Record.toEntries(dispatches), ([locale, dispatch]) =>
    Array.map(resourcesOf(dispatch), (resource) => ({ locale, resource })),
  );
  const passed: Passed = {
    args: distinct(
      Array.flatMap(all, ({ resource }) => resource.args),
      (arg) => arg.value,
    ),
    counts: distinct(
      Array.flatMap(all, ({ locale, resource }) =>
        ResourceBody.$is("Plural")(resource.body)
          ? [countOf(locale)(resource.body.selector.name)]
          : [],
      ),
      (value) => value,
    ),
  };
  const every: ReadonlyArray<Reached> = Array.flatMap(Record.values(dispatches), (value) =>
    reached(value),
  );
  const wanted = Array.dedupeWith(every, (left, right) => left.key === right.key);
  return Record.map(dispatches, (own, locale) => {
    const dispatch = mapResources(own, renumbered(passed, countOf(locale)));
    return {
      dispatch,
      resources: Array.flatMap(wanted, ({ key, path }) =>
        Option.toArray(Option.map(follow(dispatch, path), (found) => ({ ...found, key }))),
      ),
    };
  });
};
