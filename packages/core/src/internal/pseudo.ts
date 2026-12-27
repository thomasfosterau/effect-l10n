import * as Arr from "effect/Array";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { MessageId } from "../Catalog";
import type { Locale } from "../Locale";
import * as DataModel from "../messageformat/DataModel";
import { parseResult } from "../messageformat/Parser";
import { serialize } from "../messageformat/Serializer";
import { type Source, Translation } from "../Translation";

/** The tags CLDR and Android reserve: accented Latin text, and mirrored text. */
export const PseudoLocale = Schema.Literals(["en-XA", "ar-XB"]);

export type PseudoLocale = typeof PseudoLocale.Type;

const plain = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
const accented = "áƀçðéƒĝĥîĵķļɱñöþǫŕšţûṽŵẋýžÅƁÇÐÉƑĜĤÎĴĶĻṀÑÖÞǪŔŠŢÛṼŴẊÝŽ";

const accents: R.ReadonlyRecord<string, string> = /* @__PURE__ */ R.fromEntries(
  /* @__PURE__ */ Arr.zip(
    /* @__PURE__ */ Arr.fromIterable(plain),
    /* @__PURE__ */ Arr.fromIterable(accented),
  ),
);

const lengthened = /[aeou]/i;

/** Accents each letter, and doubles most vowels: about 30% more in English. */
const accentText = (text: string): string =>
  Arr.join(
    Arr.map(Arr.fromIterable(text), (character) => {
      const letter = Option.getOrElse(R.get(accents, character), () => character);
      return lengthened.test(character) ? `${letter}${letter}` : letter;
    }),
    "",
  );

const word = /\p{L}[\p{L}\p{M}'’]*/gu;

/** Wraps each word in a right-to-left override, as Android's `ar-XB` does. */
const mirrorText = (text: string): string =>
  text.replace(word, (letters) => `\u200F\u202E${letters}\u202C\u200F`);

const mapText = (pattern: DataModel.Pattern, f: (text: string) => string): DataModel.Pattern =>
  Arr.map(pattern, (part) => (P.isString(part) ? f(part) : part));

const transforms: R.ReadonlyRecord<
  PseudoLocale,
  (pattern: DataModel.Pattern) => DataModel.Pattern
> = {
  "en-XA": (pattern) =>
    Arr.isReadonlyArrayEmpty(pattern) ? pattern : ["[", ...mapText(pattern, accentText), "]"],
  "ar-XB": (pattern) => mapText(pattern, mirrorText),
};

/** `message` with only its literal text changed for the pseudo-locale. */
export const pseudoMessage = (
  message: DataModel.Message,
  locale: PseudoLocale,
): DataModel.Message => {
  const transform = transforms[locale];
  return Match.value(message).pipe(
    Match.discriminatorsExhaustive("type")({
      message: ({ declarations, pattern }): DataModel.Message =>
        new DataModel.PatternMessage({ declarations, pattern: transform(pattern) }),
      select: ({ declarations, selectors, variants }): DataModel.Message =>
        new DataModel.SelectMessage({
          declarations,
          selectors,
          variants: Arr.map(
            variants,
            ({ keys, value }) => new DataModel.Variant({ keys, value: transform(value) }),
          ),
        }),
    }),
  );
};

/** The pseudo-locale's translation of every message that needs translating. */
export const pseudoTranslations = (
  sources: ReadonlyArray<Source>,
  locale: Locale,
  pseudo: PseudoLocale,
): ReadonlyArray<Translation> =>
  Arr.filterMap(sources, ({ id, message, doNotTranslate }) => {
    if (doNotTranslate) return Result.failVoid;
    const source = serialize(pseudoMessage(message, pseudo));
    // Parsed again, so that its spans are offsets into its own source.
    return Result.map(
      Result.all([Schema.decodeResult(MessageId)(id), parseResult(source)]),
      ([messageId, parsed]) =>
        new Translation({ messageId, locale, source, message: parsed, state: "final" }),
    ).pipe(Result.mapError(() => undefined));
  });
