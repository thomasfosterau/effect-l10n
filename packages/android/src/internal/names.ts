// Android resource names for the core's resource keys.
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import * as Str from "effect/String";

/** Java's reserved words, which can't be fields of `R.string`. */
const reserved = Str.split(
  "abstract assert boolean break byte case catch char class const continue default do double else enum extends false final finally float for goto if implements import instanceof int interface long native new null package private protected public return short static strictfp super switch synchronized this throw throws transient true try void volatile while _",
  " ",
);

/** A resource name for text: `basket.items` is `basket_items`. */
export const resourceName = (text: string): string => {
  const name = text.replaceAll(/[^\p{L}\p{N}_]/gu, "_");
  return Arr.contains(reserved, name) ? `${name}_` : /^\p{N}/u.test(name) ? `_${name}` : name;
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
): R.ReadonlyRecord<string, string> => {
  const base = resourceName(`${prefix}${id}`);
  return Arr.reduce(keys, R.empty<string, string>(), (names, key) => {
    const path = key.slice(id.length + 1);
    const name = path === "" ? base : `${base}__${branchName(path)}`;
    const taken = R.values(names);
    const free = Arr.findFirst(
      [name, ...Arr.map(Arr.range(2, taken.length + 2), (i) => `${name}_${i}`)],
      (each) => !Arr.contains(taken, each),
    );
    return R.set(
      names,
      key,
      Option.getOrElse(free, () => name),
    );
  });
};
