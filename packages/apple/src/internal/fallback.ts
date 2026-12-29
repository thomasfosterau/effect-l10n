// The rule every target follows: a text from another language or script
// formats in its own locale — plurals, numbers, dates and direction — decided
// at compile time from `LocaleMessage.from`, which the runtime can't infer: a
// translation that compiles to the same code as its fallback looks the same
// as a missing one. Regional inheritance within a language keeps the
// requested locale, so `en-AU` text from `en-001` still formats as
// Australian.
import * as Lowering from "@thomasfosterau/effect-l10n/compiler/Lowering";
import {
  type Dispatch,
  dispatchFor,
  type ResourceOptions,
} from "@thomasfosterau/effect-l10n/compiler/internal/native";
import * as R from "effect/Record";

const languageAndScript = (locale: string): string => {
  const { language, script } = new Intl.Locale(locale).maximize();
  return `${language}-${script}`;
};

/**
 * The locale a locale's text formats in: its own, unless the text is from
 * another language or script, when it is that text's locale.
 */
export const formatLocaleOf = (locale: string, from: string): string =>
  languageAndScript(locale) === languageAndScript(from) ? locale : from;

/** The locale a lowered locale's text formats in. */
export const formatLocaleOfLowered = (lowered: Lowering.Lowered): string =>
  formatLocaleOf(String(lowered.locale), String(lowered.from));

/**
 * A message's dispatch in one locale, generated as the locale the text is
 * from when that is another language or script, so its resources hold that
 * language's plurals and direction.
 */
export const dispatchInLocale = (
  message: Lowering.Message,
  lowered: Lowering.Lowered,
  options: ResourceOptions,
): Dispatch =>
  dispatchFor(
    message,
    formatLocaleOfLowered(lowered) === String(lowered.locale)
      ? lowered
      : new Lowering.Lowered({
          locale: lowered.from,
          from: lowered.from,
          declarations: lowered.declarations,
          plan: lowered.plan,
          preformat: lowered.preformat,
        }),
    options,
  );

/** A message's dispatch in every locale, each as its text's own locale. */
export const dispatchesIn = (
  message: Lowering.Message,
  options: ResourceOptions,
): R.ReadonlyRecord<string, Dispatch> =>
  R.map(message.locales, (lowered) => dispatchInLocale(message, lowered, options));
