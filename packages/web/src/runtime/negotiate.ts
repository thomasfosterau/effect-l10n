import { type Locale, locales, parents } from "./generated";

const truncate = (tag: string): string | undefined => {
  const subtags = tag.split("-");
  subtags.pop();
  while (subtags.length > 0 && subtags[subtags.length - 1]!.length === 1) subtags.pop();
  return subtags.length > 0 ? subtags.join("-") : undefined;
};
const parentOf = (tag: string): string | undefined => {
  if (parents === undefined) return truncate(tag);
  const key = tag.toLowerCase();
  return Object.prototype.hasOwnProperty.call(parents, key) ? parents[key] : truncate(tag);
};

/** RFC 4647 lookup along CLDR parents: the first locale a requested tag, or one of its parents, names. */
export const negotiate = (requested: ReadonlyArray<string>): Locale | undefined => {
  for (const range of requested) {
    for (let tag: string | undefined = range; tag !== undefined; tag = parentOf(tag)) {
      const wanted = tag.toLowerCase();
      const found = locales.find((locale) => locale.toLowerCase() === wanted);
      if (found !== undefined) return found;
    }
  }
  return undefined;
};
