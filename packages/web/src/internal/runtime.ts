// The emitted `runtime.js`: the project's locales and the current locale,
// resolved through the configured strategies in order. Only the configured
// strategies, and the URL helpers only with the `url` strategy, are emitted.
import * as Array from "effect/Array";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as cookie from "../runtime/cookie.ts?emitted";
import * as customModule from "../runtime/custom.ts?emitted";
import * as globalVariable from "../runtime/globalVariable.ts?emitted";
import * as header from "../runtime/header.ts?emitted";
import * as loading from "../runtime/loading.ts?emitted";
import * as locale from "../runtime/locale.ts?emitted";
import * as localStorage from "../runtime/localStorage.ts?emitted";
import * as message from "../runtime/message.ts?emitted";
import * as negotiate from "../runtime/negotiate.ts?emitted";
import * as pathnames from "../runtime/pathnames.ts?emitted";
import * as preferredLanguage from "../runtime/preferredLanguage.ts?emitted";
import * as redirect from "../runtime/redirect.ts?emitted";
import * as server from "../runtime/server.ts?emitted";
import * as timeZone from "../runtime/timeZone.ts?emitted";
import * as url from "../runtime/url.ts?emitted";
import * as urlBase from "../runtime/urlBase.ts?emitted";
import * as urlDomain from "../runtime/urlDomain.ts?emitted";
import * as urlPattern from "../runtime/urlPattern.ts?emitted";
import * as urlPrefix from "../runtime/urlPrefix.ts?emitted";
import type { Layout } from "./format";

/**
 * Where the runtime looks for the locale, in order.
 *
 * @category options
 * @since 0.1.0
 */
export const Strategy = Schema.Union([
  Schema.Literals([
    "url",
    "cookie",
    "header",
    "preferredLanguage",
    "localStorage",
    "globalVariable",
    "baseLocale",
  ]),
  Schema.TemplateLiteral(["custom-", Schema.String]),
]);

/**
 * @category options
 * @since 0.1.0
 */
export type Strategy = typeof Strategy.Type;

/** The options the runtime is generated from. */
export interface RuntimeOptions {
  readonly strategy: ReadonlyArray<Strategy>;
  readonly cookie: { readonly name: string; readonly maxAge: number; readonly domain?: string };
  readonly localStorageKey: string;
  readonly url: {
    readonly mode: "prefix" | "domain" | "pattern";
    readonly prefixBaseLocale: boolean;
    readonly domains?: Record.ReadonlyRecord<string, string>;
    readonly pathnames: Record.ReadonlyRecord<string, Record.ReadonlyRecord<string, string>>;
    readonly patterns: ReadonlyArray<{
      readonly pattern: string;
      readonly localized: Record.ReadonlyRecord<string, string>;
    }>;
  };
  readonly layout: Layout;
  /** The project's own functions. */
  readonly functions: Record.ReadonlyRecord<string, string>;
}

/** What the generated code embeds as JSON. */
type Embedded =
  | string
  | number
  | boolean
  | ReadonlyArray<Embedded>
  | { readonly [key: string]: Embedded };

const Json = Schema.fromJsonString(Schema.Unknown);
const json = (value: Embedded): string => Schema.encodeSync(Json)(value);

const has = (options: RuntimeOptions, strategy: Strategy) =>
  Array.contains(options.strategy, strategy);

/**
 * A strategy's part in the generated runtime: how the client reads it, how a
 * server reads a request for it, and how `setLocale` writes to it, where it
 * can; and the module that holds them.
 */
interface StrategyCode {
  readonly name: Strategy;
  readonly read: Option.Option<string>;
  readonly request: Option.Option<string>;
  readonly write: Option.Option<string>;
  readonly modules: ReadonlyArray<Emitted>;
}

/** A module of `src/runtime`, as text. */
interface Emitted {
  readonly code: string;
  readonly declarations: string;
}

/** The modules for each way a URL can name its locale. */
const urlModes: Record.ReadonlyRecord<RuntimeOptions["url"]["mode"], ReadonlyArray<Emitted>> = {
  prefix: [pathnames, urlPrefix],
  domain: [pathnames, urlDomain],
  pattern: [urlPattern],
};

const strategyCode = (name: Strategy, options: RuntimeOptions): StrategyCode => {
  const none = {
    name,
    read: Option.none(),
    request: Option.none(),
    write: Option.none(),
    modules: [],
  };
  return Match.value(name).pipe(
    Match.withReturnType<StrategyCode>(),
    Match.when("cookie", () => ({
      name,
      read: Option.some("readCookie()"),
      request: Option.some("requestCookie(request)"),
      write: Option.some("writeCookie(locale);"),
      modules: [cookie],
    })),
    Match.when("localStorage", () => ({
      ...none,
      read: Option.some("readStorage()"),
      write: Option.some("writeStorage(locale);"),
      modules: [localStorage],
    })),
    Match.when("preferredLanguage", () => ({
      ...none,
      read: Option.some("readLanguages()"),
      modules: [preferredLanguage],
    })),
    Match.when("url", () => ({
      name,
      read: Option.some("readUrl()"),
      request: Option.some("extractLocaleFromUrl(request.url)"),
      write: Option.some("const navigated = writeUrl(locale, reload);"),
      modules: [urlBase, ...urlModes[options.url.mode], url],
    })),
    Match.when("globalVariable", () => ({
      ...none,
      read: Option.some("readGlobal()"),
      write: Option.some("writeGlobal(locale);"),
      modules: [globalVariable],
    })),
    Match.when("baseLocale", () => ({
      ...none,
      read: Option.some("baseLocale"),
      request: Option.some("baseLocale"),
    })),
    Match.when("header", () => ({
      ...none,
      request: Option.some("requestLanguages(request)"),
      modules: [header],
    })),
    Match.orElse((strategy) => {
      const custom = json(strategy.slice("custom-".length));
      return {
        name,
        read: Option.some(`readCustom(${custom})`),
        request: Option.some(`requestCustom(${custom}, request)`),
        write: Option.some(`writeCustom(${custom}, locale);`),
        modules: [customModule],
      };
    }),
  );
};

const strategyCodes = (options: RuntimeOptions): ReadonlyArray<StrategyCode> =>
  Array.map(Array.dedupe(options.strategy), (name) => strategyCode(name, options));

/** The modules of `src/runtime` a project's `runtime.js` is made of. */
const modules = (options: RuntimeOptions): ReadonlyArray<Emitted> => [
  negotiate,
  locale,
  ...Array.dedupe(Array.flatMap(strategyCodes(options), ({ modules: own }) => own)),
  ...(options.layout === "split" ? [loading] : []),
  timeZone,
];

/** A `switch` over the strategies that have an expression. */
const cases = (codes: ReadonlyArray<StrategyCode>, key: "read" | "request"): string =>
  Array.join(
    Array.getSomes(
      Array.map(codes, (code) =>
        Option.map(code[key], (value) => `    case ${json(code.name)}: return ${value};\n`),
      ),
    ),
    "",
  );

const urlConstants = (options: RuntimeOptions["url"]): ReadonlyArray<string> =>
  Match.value(options.mode).pipe(
    Match.when("pattern", () => [`const patterns = ${json(options.patterns)};`]),
    Match.when("prefix", () => [
      `const pathnames = ${json(options.pathnames)};`,
      `const prefixBaseLocale = ${json(options.prefixBaseLocale)};`,
    ]),
    Match.when("domain", () => [
      `const pathnames = ${json(options.pathnames)};`,
      `const domains = ${json(options.domains ?? {})};`,
    ]),
    Match.exhaustive,
  );

/** The constants of `generated.d.ts` that only a strategy reads. */
const strategyConstants = (options: RuntimeOptions): ReadonlyArray<string> => [
  ...(has(options, "cookie")
    ? [
        `const cookieName = ${json(options.cookie.name)};`,
        `const cookieAttributes = ${json(
          `; path=/; max-age=${options.cookie.maxAge}; samesite=lax${options.cookie.domain === undefined ? "" : `; domain=${options.cookie.domain}`}`,
        )};`,
      ]
    : []),
  ...(has(options, "localStorage")
    ? [`const localStorageKey = ${json(options.localStorageKey)};`]
    : []),
  ...(has(options, "url") ? urlConstants(options.url) : []),
];

const joined = (emitted: ReadonlyArray<Emitted>, key: keyof Emitted): string =>
  Array.join(
    Array.filter(
      Array.map(emitted, (module) => module[key]),
      String.isNonEmpty,
    ),
    "\n\n",
  );

/** Generated `runtime.js`. */
export const runtimeModule = (
  locales: ReadonlyArray<string>,
  baseLocale: string,
  parents: Record.ReadonlyRecord<string, string>,
  rightToLeft: ReadonlyArray<string>,
  defaultTimeZone: Option.Option<string>,
  options: RuntimeOptions,
): string => {
  const codes = strategyCodes(options);
  const writes = Array.getSomes(Array.map(codes, ({ write }) => write));
  const usesUrl = has(options, "url");
  return `// Generated by effect-l10n. Do not edit.
/** The project's locales. */
export const locales = ${json(locales)};

/** The locale messages fall back to. */
export const baseLocale = ${json(baseLocale)};

/** Where the locale is looked for, in order. */
export const strategy = ${json(Array.dedupe(options.strategy))};

/** The time zone dates and times are in unless another is set; the host's if undefined. */
export const defaultTimeZone = ${Option.match(defaultTimeZone, { onNone: () => "undefined", onSome: json })};

const rightToLeft = ${json(rightToLeft)};
const parents = ${Record.isEmptyRecord(parents) ? "undefined" : json(parents)};
const usesUrl = ${json(usesUrl)};
${Array.join(strategyConstants(options), "\n")}

const readLocale = (name) => {
  switch (name) {
${cases(codes, "read")}  }
};
const requestLocale = (name, request) => {
  switch (name) {
${cases(codes, "request")}  }
};
const writeLocale = (locale, reload) => {
${Array.join(
  Array.map(writes, (write) => `  ${write}\n`),
  "",
)}  return ${usesUrl ? "navigated" : "false"};
};

${joined(modules(options), "code")}
`;
};

/** The types the default functions give their parts. */
const partTypes = ["string", "number", "datetime", "l10n:list", "l10n:relativeTime"];

/** Generated `runtime.d.ts`. */
export const runtimeDeclarations = (
  locales: ReadonlyArray<string>,
  baseLocale: string,
  options: RuntimeOptions,
): string => {
  const union = (values: ReadonlyArray<string>) =>
    Array.isReadonlyArrayEmpty(values) ? "never" : Array.join(Array.map(values, json), " | ");
  return `// Generated by effect-l10n. Do not edit.
/** One of the project's locales. */
export type Locale = ${union(locales)};

/** A strategy the runtime reads the locale from. */
export type Strategy = ${union(Array.dedupe(options.strategy))};

/** What a formatted placeholder's part can be: a type a default function gives, or one of the project's own functions. */
export type PartType = ${union(Array.dedupe([...partTypes, ...Record.keys(options.functions)]))};

/** The project's locales. */
export declare const locales: readonly [${Array.join(Array.map(locales, json), ", ")}];

/** The locale messages fall back to. */
export declare const baseLocale: ${json(baseLocale)};

/** Where the locale is looked for, in order. */
export declare const strategy: ReadonlyArray<Strategy>;

/** The config's time zone, which dates and times are in unless another is set. */
export declare const defaultTimeZone: string | undefined;

${joined([...modules(options), message], "declarations")}
`;
};

/** Generated `server.js`: SSR middleware on the standard `Request` and `Response`. */
export const serverModule = (options: RuntimeOptions): string => {
  const split = options.layout === "split";
  const usesUrl = has(options, "url");
  const imports = [
    "baseLocale",
    "extractLocaleFromRequest",
    "getTimeZone",
    "knownTimeZone",
    ...(split ? ["loadLocale"] : []),
    "localeDirection",
    ...(usesUrl ? ["localizeUrl"] : []),
    "overwriteGetLocale",
    "overwriteGetTimeZone",
  ];
  return `// Generated by effect-l10n. Do not edit.
import { ${Array.join(imports, ", ")} } from "./runtime.js";

const prepare = ${split ? "loadLocale" : "() => undefined"};
${usesUrl ? redirect.code : "const redirectTo = () => undefined;"}

${server.code}
`;
};

/** Generated `server.d.ts`. */
export const serverDeclarations = `// Generated by effect-l10n. Do not edit.
import type { Locale } from "./runtime.js";

${server.declarations}
`;
