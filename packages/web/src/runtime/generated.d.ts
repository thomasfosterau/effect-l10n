// What the target generates for a project, for the modules here to check
// against: its locales and options as constants, and the functions that say
// which strategies it reads, asks a request for and writes to.

/** One of the project's locales: a union of their tags in the emitted declarations. */
export type Locale = string & { readonly Locale: unique symbol };
/** One of the configured strategies, likewise. */
export type Strategy = string & { readonly Strategy: unique symbol };
/** What formats a placeholder; the emitted declarations add the project's own functions. */
export type PartType = "string" | "number" | "datetime" | "l10n:list" | "l10n:relativeTime";

export declare const locales: ReadonlyArray<Locale>;
export declare const baseLocale: Locale;
export declare const strategy: ReadonlyArray<Strategy>;
export declare const defaultTimeZone: string | undefined;

/** The locales written right to left. */
export declare const rightToLeft: ReadonlyArray<string>;
/** The directions of the project's locales that aren't `ltr`. */
export declare const dirs: Readonly<Record<string, "ltr" | "rtl">>;
/** The locales each locale falls back to. */
export declare const chains: Readonly<Record<string, ReadonlyArray<string>>>;
/** CLDR's parents, by tag in lower case, where truncating the tag doesn't give them; undefined if none. */
export declare const parents: Readonly<Record<string, string>> | undefined;

/** Whether `url` is one of the strategies. */
export declare const usesUrl: boolean;
export declare const readLocale: (name: Strategy) => unknown;
export declare const requestLocale: (name: Strategy, request: Request) => unknown;
/** Whether it went to another URL. */
export declare const writeLocale: (locale: Locale, reload: boolean) => boolean;

export declare const cookieName: string;
/** What follows the cookie's value: its path, age and domain. */
export declare const cookieAttributes: string;
export declare const localStorageKey: string;
export declare const pathnames: Readonly<Record<string, Readonly<Record<string, string>>>>;
export declare const prefixBaseLocale: boolean;
export declare const domains: Readonly<Record<string, string>>;
export declare const patterns: ReadonlyArray<{
  readonly pattern: string;
  readonly localized: Readonly<Record<string, string>>;
}>;

/** Waits for a request's messages, in the `split` layout. */
export declare const prepare: (locale: Locale) => Promise<void> | undefined;
