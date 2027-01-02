// Android resource names for the core's resource keys.
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as String from "effect/String";

/** Java's reserved words, which can't be fields of `R.string`. */
const reserved = String.split(
  "abstract assert boolean break byte case catch char class const continue default do double else enum extends false final finally float for goto if implements import instanceof int interface long native new null package private protected public return short static strictfp super switch synchronized this throw throws transient true try void volatile while _",
  " ",
);

/** A resource name for text: `basket.items` is `basket_items`. */
export const resourceName = (text: string): string => {
  const name = text.replaceAll(/[^\p{L}\p{N}_]/gu, "_");
  return Array.contains(reserved, name) ? `${name}_` : /^\p{N}/u.test(name) ? `_${name}` : name;
};

/** What follows a message's name for the decisions that lead to a resource. */
const branchName = (path: string): string =>
  path
    .replaceAll(/=\*(?=\/|$)/g, "_else")
    .replaceAll(/=-(?=\d)/g, "_minus_")
    .replaceAll(/[^\p{L}\p{N}]+/gu, "_");

/** A message's resource names by the core's key: `party_invite__gender_female`. */
export const namesOfKeys = (
  id: string,
  prefix: string,
  keys: ReadonlyArray<string>,
): Record.ReadonlyRecord<string, string> => {
  const base = resourceName(`${prefix}${id}`);
  return Array.reduce(keys, Record.empty<string, string>(), (names, key) => {
    const path = key.slice(id.length + 1);
    const name = path === "" ? base : `${base}__${branchName(path)}`;
    const taken = Record.values(names);
    const free = Array.findFirst(
      [name, ...Array.map(Array.range(2, taken.length + 2), (index) => `${name}_${index}`)],
      (each) => !Array.contains(taken, each),
    );
    return Record.set(
      names,
      key,
      Option.getOrElse(free, () => name),
    );
  });
};

/** The first two that have the same key. */
export const repeated = <A>(
  all: ReadonlyArray<A>,
  keyOf: (each: A) => string,
): Option.Option<readonly [A, A]> =>
  Array.findFirst(all, (each, index) =>
    Option.map(
      Array.findFirst(Array.take(all, index), (before) => keyOf(before) === keyOf(each)),
      (before) => [before, each] as const,
    ),
  );
