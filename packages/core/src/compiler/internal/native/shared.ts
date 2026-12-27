// Resources that mean the same in every localization: each has every key any
// other has, and reads its arguments from the same positions, though the
// translations order theirs and decide their selectors differently.
import type * as Lowering from "../../Lowering";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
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
    Arr.findFirstIndex(values, (v) => keyOfValue(v) === key),
    () => values.length,
  );
};

const distinct = <A>(all: ReadonlyArray<A>, valueOf: (each: A) => Value): ReadonlyArray<A> =>
  Arr.dedupeWith(all, (a, b) => keyOfValue(valueOf(a)) === keyOfValue(valueOf(b)));

/** The resource reading its arguments from where the whole message has them. */
const renumbered =
  ({ args, counts }: Passed, countOf: (name: string) => Value) =>
  (resource: Resource): Resource => {
    const values = Arr.map(args, (a) => a.value);
    const positions = Arr.map(resource.args, (a) => indexIn(values, a.value) + 1);
    const format = (segments: Format): Format =>
      Arr.map(segments, (segment) =>
        P.isString(segment) ? segment : { arg: positions[segment.arg - 1] ?? segment.arg },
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
            categories: Arr.map(categories, (c) => ({
              category: c.category,
              format: format(c.format),
            })),
          }),
      }),
    };
  };

const mapResources = (dispatch: Dispatch, f: (resource: Resource) => Resource): Dispatch =>
  Dispatch.$match(dispatch, {
    Unit: ({ resource }) => Dispatch.Unit({ resource: f(resource) }),
    Branch: ({ selector, branches }) =>
      Dispatch.Branch({
        selector,
        branches: Arr.map(branches, ({ world, tree }) => ({ world, tree: mapResources(tree, f) })),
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
      Arr.flatMap(branches, ({ world, tree }) =>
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
          Arr.findFirst(branches, ({ world }) => Arr.contains(path, segmentOf(selector, world))),
          () => Arr.last(branches),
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
  dispatches: R.ReadonlyRecord<string, Dispatch>,
): R.ReadonlyRecord<string, Shared> => {
  const types = typesOf(message);
  const countOf = (locale: string) => (name: string) =>
    resolveSelector(message.locales[locale]?.declarations ?? [], R.keys(types), name);
  const all = Arr.flatMap(R.toEntries(dispatches), ([locale, dispatch]) =>
    Arr.map(resourcesOf(dispatch), (resource) => ({ locale, resource })),
  );
  const passed: Passed = {
    args: distinct(
      Arr.flatMap(all, ({ resource }) => resource.args),
      (a) => a.value,
    ),
    counts: distinct(
      Arr.flatMap(all, ({ locale, resource }) =>
        ResourceBody.$is("Plural")(resource.body)
          ? [countOf(locale)(resource.body.selector.name)]
          : [],
      ),
      (value) => value,
    ),
  };
  const every: ReadonlyArray<Reached> = Arr.flatMap(R.values(dispatches), (d) => reached(d));
  const wanted = Arr.dedupeWith(every, (a, b) => a.key === b.key);
  return R.map(dispatches, (own, locale) => {
    const dispatch = mapResources(own, renumbered(passed, countOf(locale)));
    return {
      dispatch,
      resources: Arr.flatMap(wanted, ({ key, path }) =>
        Option.toArray(Option.map(follow(dispatch, path), (found) => ({ ...found, key }))),
      ),
    };
  });
};
