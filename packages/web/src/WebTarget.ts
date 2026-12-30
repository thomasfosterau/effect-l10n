/**
 * The web target: one tree-shakeable ES module per message, typed by its
 * `.d.ts`, over a small generated runtime that resolves the locale through
 * the configured strategies. The output is plain JavaScript that calls
 * `Intl` directly: no Effect and no MessageFormat parser.
 *
 * @since 0.1.0
 */
import type * as Config from "@thomasfosterau/effect-l10n/Config";
import * as Lowering from "@thomasfosterau/effect-l10n/compiler/Lowering";
import { directionOf } from "@thomasfosterau/effect-l10n/messageformat/Formatter";
import { type FileTree, make, type Target } from "@thomasfosterau/effect-l10n/compiler/Target";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { helpersUsed, hoist, implementation, quote } from "./internal/codegen";
import {
  type Chains,
  chainsOf,
  formatLocalesOf,
  negotiationParents,
  ownImplementations,
} from "./internal/fallback";
import { formatDeclarations, formatModule, functions } from "./internal/format";
import {
  runtimeDeclarations,
  runtimeModule,
  serverDeclarations,
  serverModule,
  Strategy,
} from "./internal/runtime";
import { docComment, messageType } from "./internal/types";

export { Strategy } from "./internal/runtime";

const withDefault = <S extends Schema.Top>(schema: S, value: S["Encoded"]) =>
  schema.pipe(Schema.withDecodingDefaultKey(Effect.succeed(value)));

const CookieName = Schema.String.check(
  Schema.isPattern(/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u, { identifier: "CookieName" }),
);

const Hostname = Schema.String.check(
  Schema.isPattern(
    /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/u,
    { identifier: "Hostname" },
  ),
);

/**
 * The cookie the `cookie` strategy reads and `setLocale` writes.
 *
 * @category options
 * @since 0.1.0
 */
export const CookieOptions = Schema.Struct({
  name: withDefault(CookieName, "l10n-locale").annotateKey({ description: "The cookie's name" }),
  /** In seconds; 400 days, the most browsers keep, by default. */
  maxAge: withDefault(Schema.Int.check(Schema.isGreaterThan(0)), 34_560_000).annotateKey({
    description: "How long it lasts, in seconds; 400 days, the most browsers keep, by default",
  }),
  domain: Schema.optionalKey(Hostname).annotateKey({
    description: "The domain it is for; without it, the page's host",
  }),
});

/**
 * @category options
 * @since 0.1.0
 */
export type CookieOptions = typeof CookieOptions.Type;

/**
 * A route for the `url` strategy's `pattern` mode: a canonical `URLPattern`
 * pathname, and its pathname in each locale. The patterns' groups carry
 * over: `/blog/:slug` ↔ `/de/blog/:slug`. A locale it doesn't list keeps
 * the canonical pathname.
 *
 * @category options
 * @since 0.1.0
 */
export const UrlPattern = Schema.Struct({
  pattern: Schema.String,
  localized: Schema.Record(Schema.String, Schema.String),
});

/**
 * @category options
 * @since 0.1.0
 */
export type UrlPattern = typeof UrlPattern.Type;

/**
 * How the `url` strategy puts the locale in a URL.
 *
 * - `mode`: a path `prefix` (`/de/about`), a `domain` per locale, or
 *   `pattern`s.
 * - `prefixBaseLocale`: whether the base locale has a prefix too.
 * - `domains`: each locale's host, for `domain` mode.
 * - `pathnames`: localised paths, by canonical path and then locale, such
 *   as `{ "/about": { de: "/ueber-uns" } }`, for `prefix` and `domain` mode.
 * - `patterns`: routes for `pattern` mode, each a canonical `URLPattern`
 *   pathname and its pathname in each locale, such as
 *   `{ pattern: "/blog/:slug", localized: { de: "/de/blog/:slug", en: "/blog/:slug" } }`.
 *   The first route, and within it the first locale, whose localised
 *   pathname matches a URL names its locale.
 *
 * @category options
 * @since 0.1.0
 */
export const UrlOptions = Schema.Struct({
  mode: withDefault(Schema.Literals(["prefix", "domain", "pattern"]), "prefix").annotateKey({
    description: "A path `prefix` (`/de/about`), a `domain` per locale, or `pattern`s",
  }),
  prefixBaseLocale: withDefault(Schema.Boolean, false).annotateKey({
    description: "Whether the base locale has a prefix too",
  }),
  domains: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)).annotateKey({
    description: "Each locale's host, for `domain` mode",
  }),
  pathnames: withDefault(
    Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.String)),
    {},
  ).annotateKey({
    description:
      "Localised paths, by canonical path and then locale, for `prefix` and `domain` mode",
  }),
  patterns: withDefault(Schema.Array(UrlPattern), []).annotateKey({
    description:
      "Routes for `pattern` mode: each a `pattern`, and that pathname `localized` by locale",
  }),
});

/**
 * @category options
 * @since 0.1.0
 */
export type UrlOptions = typeof UrlOptions.Type;

/**
 * The web target's options.
 *
 * - `strategy`: where the runtime looks for the locale, in order.
 * - `cookie`, `localStorageKey`, `url`: each strategy's settings.
 * - `output`: `js` for `.js` with `.d.ts`, or `ts` for TypeScript message
 *   modules.
 * - `functions`: JavaScript implementations of the project's own
 *   functions, by MessageFormat name: each the source of a definition
 *   object, which `internal.js` embeds (see `docs/web.md`). One named after
 *   a default function replaces it.
 * - `layout`: `inline` puts every locale of a message in its module; `split`
 *   puts each locale in a module of its own, which `loadLocale` imports;
 *   `perLocale` adds a tree per locale, `messages/<locale>/`, whose
 *   messages format in that locale alone, for a build per locale.
 * - `bidiIsolation`: whether a message wraps its placeholders in Unicode
 *   isolates when the call doesn't say; `default` does, as the reference
 *   formatter does, and `none` doesn't. A call's own `bidiIsolation` wins.
 *
 * @category options
 * @since 0.1.0
 */
export const Options = Schema.Struct({
  strategy: withDefault(Schema.Array(Strategy), [
    "cookie",
    "globalVariable",
    "preferredLanguage",
    "baseLocale",
  ]).annotateKey({ description: "Where the runtime looks for the locale, in order" }),
  cookie: withDefault(CookieOptions, {}).annotateKey({
    description: "The `cookie` strategy's settings",
  }),
  localStorageKey: withDefault(Schema.String, "l10n-locale").annotateKey({
    description: "The key the `localStorage` strategy keeps the locale under",
  }),
  url: withDefault(UrlOptions, {}).annotateKey({
    description: "How the `url` strategy puts the locale in a URL",
  }),
  output: withDefault(Schema.Literals(["js", "ts"]), "js").annotateKey({
    description: "`js` for `.js` with `.d.ts`, or `ts` for TypeScript message modules",
  }),
  functions: withDefault(Schema.Record(Schema.String, Schema.String), {}).annotateKey({
    description: "JavaScript for the project's own functions, by MessageFormat name",
  }),
  layout: withDefault(Schema.Literals(["inline", "split", "perLocale"]), "inline").annotateKey({
    description:
      "Where a message's locales go: all in its module, one module per locale loaded on demand, or a tree per locale as well",
  }),
  bidiIsolation: withDefault(Schema.Literals(["default", "none"]), "default").annotateKey({
    description:
      "`default` wraps placeholders in Unicode isolates as the reference formatter does; `none` doesn't. A call's own option wins",
  }),
}).check(
  Schema.makeFilter(
    (options) =>
      !Arr.contains(options.strategy, "url") ||
      options.url.mode !== "domain" ||
      options.url.domains !== undefined ||
      "the url strategy's domain mode needs url.domains",
    {
      identifier: "DomainsForDomainMode",
      title: "domains for domain mode",
      description: "url.domains is set when the url strategy uses domain mode",
    },
  ),
  Schema.makeFilter(
    (options) =>
      !Arr.contains(options.strategy, "url") ||
      options.url.mode !== "pattern" ||
      Arr.isReadonlyArrayNonEmpty(options.url.patterns) ||
      "the url strategy's pattern mode needs url.patterns",
    {
      identifier: "PatternsForPatternMode",
      title: "patterns for pattern mode",
      description: "url.patterns is set when the url strategy uses pattern mode",
    },
  ),
);

/**
 * @category options
 * @since 0.1.0
 */
export type Options = typeof Options.Type;

const reserved = Str.split(
  "arguments await break case catch class const continue debugger default delete do else enum eval export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield",
  " ",
);

/**
 * A message ID's export name: its segments in `camelCase`, joined by `_`
 * (`checkout_totalPrice` for `checkout.totalPrice`).
 *
 * @category identifiers
 * @since 0.1.0
 */
export const identifierOf = (id: string): string => {
  const name = Arr.join(Arr.map(Str.split(id, "."), Str.camelCase), "_");
  return Arr.contains(reserved, name) ? `${name}_` : name;
};

const header = "// Generated by effect-l10n. Do not edit.\n";

/** What every message module is emitted against: the base locale and each locale's chain. */
interface Fallback {
  readonly base: string;
  readonly chains: Chains;
}

/** A message's formatting locales, as a second argument, where any locale's text formats in another. */
const formatsArgument = (message: Lowering.Message): string => {
  const formats = formatLocalesOf(message.locales);
  return Arr.isReadonlyArrayEmpty(R.keys(formats))
    ? ""
    : `, { ${Arr.join(
        Arr.map(R.toEntries(formats), ([locale, format]) => `${quote(locale)}: ${quote(format)}`),
        ", ",
      )} }`;
};

/**
 * A message's implementations by locale, for the locales the runtime can't
 * reach one through along their chain.
 */
const ownCode = (
  message: Lowering.Message,
  options: Options,
  fallback: Fallback,
): R.ReadonlyRecord<string, string> =>
  ownImplementations(
    R.map(message.locales, implementation(R.keys(options.functions))),
    fallback.base,
    fallback.chains,
  );

/** A message's module: its locales' implementations, shared where they are the same. */
const messageModule = (
  message: Lowering.Message,
  byLocale: R.ReadonlyRecord<string, string>,
  options: Options,
): string => {
  const { output } = options;
  const name = identifierOf(message.id);
  const hoisted = hoist(R.values(byLocale));
  const distinct = Arr.dedupe(hoisted.codes);
  const named = R.fromEntries(Arr.zip(R.keys(byLocale), hoisted.codes));
  const constant = (code: string) =>
    `_${Option.getOrElse(
      Arr.findFirstIndex(distinct, (d) => d === code),
      () => 0,
    )}`;
  const typed = output === "ts" ? ": Impl" : "";
  const body = `${Arr.join(
    [
      ...Arr.match(hoisted.sites, { onEmpty: () => [], onNonEmpty: (s) => [Arr.join(s, "\n")] }),
      ...Arr.map(distinct, (code, i) => `const _${i}${typed} = ${code};`),
    ],
    "\n\n",
  )}

${docComment(message)}export const ${name}${
    output === "ts" ? `: ${messageType(message, message.params)}` : ""
  } = /* @__PURE__ */ $message({ ${Arr.join(
    Arr.map(R.toEntries(named), ([locale, code]) => `${quote(locale)}: ${constant(code)}`),
    ", ",
  )} }${formatsArgument(message)});
`;
  const imports = `import { ${Arr.join(helpersUsed(body), ", ")} } from "../internal.js";\n`;
  const types =
    output === "ts"
      ? `import type { Impl } from "../internal.js";\nimport type { Message } from "../runtime.js";\n`
      : "";
  return `${header}${imports}${types}\n${body}`;
};

/**
 * A split message's locale modules: for each locale with its own
 * implementation, the first such locale with the same code, whose module
 * both import.
 */
const moduleLocales = (
  byLocale: R.ReadonlyRecord<string, string>,
): R.ReadonlyRecord<string, string> =>
  R.map(
    byLocale,
    (code, locale) =>
      Option.getOrElse(
        Arr.findFirst(R.toEntries(byLocale), ([, other]) => other === code),
        () => [locale, code] as const,
      )[0],
  );

/** A split message's module: a loader per locale, over its locale modules. */
const splitModule = (
  message: Lowering.Message,
  byLocale: R.ReadonlyRecord<string, string>,
  options: Options,
): string => {
  const { output } = options;
  const name = identifierOf(message.id);
  const types = output === "ts" ? `import type { Message } from "../runtime.js";\n` : "";
  return `${header}import { $split } from "../internal.js";\n${types}
${docComment(message)}export const ${name}${
    output === "ts" ? `: ${messageType(message, message.params)}` : ""
  } = /* @__PURE__ */ $split({ ${Arr.join(
    Arr.map(
      R.toEntries(moduleLocales(byLocale)),
      ([locale, from]) => `${quote(locale)}: () => import(${quote(`./${from}/${message.id}.js`)})`,
    ),
    ", ",
  )} }${formatsArgument(message)});
`;
};

/** One locale of a split message: its implementation, as the module's default export. */
const localeModule = (marked: string, options: Options): string => {
  const { output } = options;
  const hoisted = hoist([marked]);
  const code = Arr.join(hoisted.codes, "");
  const sites = Arr.join(
    Arr.map(hoisted.sites, (site) => `${site}\n`),
    "",
  );
  const imports = `import { ${Arr.join(helpersUsed(`${sites}${code}`), ", ")} } from "../../internal.js";\n`;
  const declared = Arr.isReadonlyArrayEmpty(hoisted.sites) ? "" : `\n${sites}`;
  return output === "ts"
    ? `${header}${imports}import type { Impl } from "../../internal.js";\n${declared}\nconst impl: Impl = ${code};\n\nexport default impl;\n`
    : `${header}${imports}${declared}\nexport default ${code};\n`;
};

/** A per-locale build's message: one locale's implementation, fixed to that locale. */
const perLocaleModule = (
  message: Lowering.Message,
  locale: string,
  lowered: Lowering.Lowered,
  options: Options,
): string => {
  const { output } = options;
  const hoisted = hoist([implementation(R.keys(options.functions))(lowered)]);
  const sites = Arr.join(
    Arr.map(hoisted.sites, (site) => `${site}\n\n`),
    "",
  );
  const format = Lowering.formatLocale(lowered);
  const body = `${sites}${docComment(message)}export const ${identifierOf(message.id)}${
    output === "ts" ? `: ${messageType(message, message.params)}` : ""
  } = /* @__PURE__ */ $fixed(${quote(format)}, ${quote(directionOf(format))}, ${Arr.join(
    hoisted.codes,
    "",
  )}${format === locale ? "" : `, ${quote(locale)}`});
`;
  const imports = `import { ${Arr.join(helpersUsed(body), ", ")} } from "../../internal.js";\n`;
  const types = output === "ts" ? `import type { Message } from "../../runtime.js";\n` : "";
  return `${header}${imports}${types}\n${body}`;
};

const messageDeclarations = (message: Lowering.Message, runtime = "../runtime.js"): string =>
  `${header}import type { Message } from "${runtime}";

${docComment(message)}export declare const ${identifierOf(message.id)}: ${messageType(
    message,
    message.params,
  )};
`;

/** The per-locale layout's trees: `messages/<locale>/<id>.js` and a barrel, `messages/<locale>.js`, per locale. */
const perLocaleFiles = (
  project: Lowering.Project,
  options: Options,
): ReadonlyArray<readonly [string, string]> => {
  const extension = options.output === "ts" ? "ts" : "js";
  const declared = options.output === "js";
  return Arr.flatMap(project.locales, (tag) => {
    const locale = String(tag);
    const entries = Arr.getSomes(
      Arr.map(project.messages, (message) =>
        Option.map(R.get(message.locales, locale), (lowered) => ({ message, lowered })),
      ),
    );
    const barrel = `${header}${Arr.join(
      Arr.map(
        entries,
        ({ message }) =>
          `export { ${identifierOf(message.id)} } from "./${locale}/${message.id}.js";\n`,
      ),
      "",
    )}`;
    return [
      [`messages/${locale}.${extension}`, barrel] as const,
      ...(declared ? [[`messages/${locale}.d.ts`, barrel] as const] : []),
      ...Arr.flatMap(entries, ({ message, lowered }) => [
        [
          `messages/${locale}/${message.id}.${extension}`,
          perLocaleModule(message, locale, lowered, options),
        ] as const,
        ...(declared
          ? [
              [
                `messages/${locale}/${message.id}.d.ts`,
                messageDeclarations(message, "../../runtime.js"),
              ] as const,
            ]
          : []),
      ]),
    ];
  });
};

/**
 * The output's own `package.json`: its modules are ES modules, and none does
 * anything when it is imported, so a bundler can move each message into the
 * chunks of the pages that use it. A split message registers its loader when
 * its module runs, and one left out of the first chunk would miss a
 * `loadLocale` already awaited, so that layout makes no such promise.
 */
const manifest = (options: Options): string =>
  options.layout === "split"
    ? `{ "type": "module" }\n`
    : `{ "type": "module", "sideEffects": false }\n`;

/** Every emitted file of a lowered project. */
const files = (project: Lowering.Project, options: Options): FileTree => {
  const locales = Arr.map(project.locales, String);
  const base = String(project.sourceLocale);
  const fallback: Fallback = { base, chains: chainsOf(locales, base, project.fallbacks) };
  const extension = options.output === "ts" ? "ts" : "js";
  const rightToLeft = Arr.filter(locales, (locale) => directionOf(locale) === "rtl");
  // A text can format in a locale the project doesn't serve, when a chain
  // reaches a translation there, so its direction is listed too.
  const directionLocales = Arr.dedupe([
    ...locales,
    ...Arr.flatMap(project.messages, (message) =>
      Arr.map(R.values(message.locales), (lowered) => String(lowered.from)),
    ),
  ]);
  // Left-to-right is the default, so only other directions are listed.
  const directions = `{ ${Arr.join(
    Arr.filterMap(directionLocales, (l) =>
      directionOf(l) === "ltr"
        ? Result.failVoid
        : Result.succeed(`${quote(l)}: ${quote(directionOf(l))}`),
    ),
    ", ",
  )} }`;
  const perMessage = Arr.flatMap(project.messages, (message): Array<readonly [string, string]> => {
    const own = ownCode(message, options, fallback);
    return [
      [
        `messages/${message.id}.${extension}`,
        options.layout === "split"
          ? splitModule(message, own, options)
          : messageModule(message, own, options),
      ],
      ...(options.output === "js"
        ? [[`messages/${message.id}.d.ts`, messageDeclarations(message)] as const]
        : []),
      ...(options.layout === "split"
        ? Arr.map(
            Arr.dedupeWith(R.toEntries(own), ([, a], [, b]) => a === b),
            ([locale, code]) =>
              [
                `messages/${locale}/${message.id}.${extension}`,
                localeModule(code, options),
              ] as const,
          )
        : []),
    ];
  });
  const barrel = `${header}${Arr.join(
    Arr.map(
      project.messages,
      (m) => `export { ${identifierOf(m.id)} } from "./messages/${m.id}.js";\n`,
    ),
    "",
  )}`;
  const perLocale = options.layout === "perLocale" ? perLocaleFiles(project, options) : [];
  return R.fromEntries([
    ["package.json", manifest(options)],
    [
      "runtime.js",
      runtimeModule(
        locales,
        base,
        negotiationParents(locales),
        rightToLeft,
        Option.fromUndefinedOr(project.timeZone),
        options,
      ),
    ],
    ["runtime.d.ts", runtimeDeclarations(locales, base, options)],
    [
      "internal.js",
      formatModule(
        directions,
        fallback.chains,
        options.functions,
        options.layout,
        options.bidiIsolation,
      ),
    ],
    ["internal.d.ts", formatDeclarations(options.functions, options.layout)],
    ["server.js", serverModule(options)],
    ["server.d.ts", serverDeclarations],
    [`messages.${extension}`, barrel],
    ...(options.output === "js" ? [["messages.d.ts", barrel] as const] : []),
    ...perMessage,
    ...perLocale,
  ]);
};

/**
 * The web target itself.
 *
 * @category targets
 * @since 0.1.0
 */
export const target: Target<typeof Options> = {
  name: "web",
  options: Options,
  capabilities: {
    selectors: "any",
    hasExactKeys: true,
    functions,
    markup: "keep",
    // Nothing formats ahead of the generated code, so a function it doesn't
    // implement is reported rather than preformatted.
    hasAccessors: false,
  },
  // A function it doesn't implement falls back, as the reference does for
  // an unknown one: formatting it is reported as unsupported in lowering.
  emit: (project, options) => Effect.succeed(files(project, options)),
  accessors: (id) => [identifierOf(id)],
};

/**
 * The web target for some options: it formats the project's own
 * `functions` natively, besides the defaults.
 *
 * @category targets
 * @since 0.1.0
 */
export const targetFor = (options: typeof Options.Encoded): Target<typeof Options> => ({
  ...target,
  capabilities: {
    ...target.capabilities,
    functions: Arr.dedupe([...functions, ...R.keys(options.functions ?? {})]),
  },
});

/**
 * Lists the web target in a config: `targets: [web({ strategy: ["url", "cookie", "baseLocale"] })]`.
 *
 * @category constructors
 * @since 0.1.0
 */
export const web = (options: typeof Options.Encoded): Config.Target<typeof Options> =>
  make(targetFor(options))(options);
