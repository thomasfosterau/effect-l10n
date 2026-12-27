/**
 * The shape of the runtime the web target generates (`runtime.js`), as the
 * adapters read it. Pass the module itself: `import * as runtime from
 * "./generated/l10n/web/runtime.js"`.
 *
 * @since 0.1.0
 */

/**
 * A formatted part of a message, as `.parts()` returns it. `M` is its markup's names.
 * A placeholder's `type` depends on the project's functions, so tell parts apart by
 * the properties only one kind has: `kind` for markup and `source` for a fallback.
 *
 * @since 0.1.0
 * @category models
 */
export type Part<M extends string = string> =
  | { readonly type: "text"; readonly value: string }
  | {
      readonly type: "markup";
      readonly kind: "open" | "close" | "standalone";
      readonly name: M;
      readonly options: Readonly<Record<string, unknown>>;
      readonly id?: string;
    }
  | { readonly type: "fallback"; readonly source: string }
  | { readonly type: "bidiIsolation"; readonly value: string }
  | {
      readonly type: string;
      readonly value: string;
      readonly parts: ReadonlyArray<{ readonly type: string; readonly value: string }>;
      readonly locale: string;
      readonly dir?: "ltr" | "rtl";
      readonly id?: string;
    };

/**
 * A compiled message, as far as an adapter calls it: `P` is its parameters,
 * `M` its markup's names and `L` the project's locales.
 *
 * @since 0.1.0
 * @category models
 */
export interface Message<P, M extends string, L extends string> {
  parts(params: P, options?: { readonly locale?: L }): ReadonlyArray<Part<M>>;
}

/**
 * The generated runtime. The URL helpers exist with the `url` strategy only,
 * and `loadLocale` with `layout: "split"` only.
 *
 * @since 0.1.0
 * @category models
 */
export interface Runtime<L extends string> {
  readonly locales: ReadonlyArray<L>;
  readonly baseLocale: L;
  readonly isLocale: (value: unknown) => value is L;
  readonly getLocale: () => L;
  readonly localeDirection: (locale?: L) => "ltr" | "rtl";
  readonly setLocale: (locale: L, options?: { readonly reload?: boolean }) => void;
  readonly overwriteGetLocale: (fn: () => L) => void;
  readonly onLocaleChange: (listener: (locale: L) => void) => () => void;
  readonly extractLocaleFromUrl?: (url: string) => L | undefined;
  readonly localizeHref?: (href: string, options?: { readonly locale?: L }) => string;
  readonly loadLocale?: (locale: L) => Promise<void>;
}

/**
 * The generated middleware's options: whether a `GET` is redirected to the
 * URL in the request's locale, and the request's time zone.
 *
 * @since 0.3.0
 * @category models
 */
export interface MiddlewareOptions {
  readonly redirect?: boolean;
  /** The zone dates and times are in, or how to read it from the request; the config's by default. */
  readonly timeZone?: string | ((request: Request) => string | undefined) | undefined;
}

/**
 * The generated `server.js`.
 *
 * @since 0.1.0
 * @category models
 */
export interface Server<L extends string> {
  readonly middleware: (
    request: Request,
    resolve: (args: {
      readonly request: Request;
      readonly locale: L;
      readonly dir: "ltr" | "rtl";
    }) => Response | Promise<Response>,
    options?: MiddlewareOptions,
  ) => Promise<Response>;
}
