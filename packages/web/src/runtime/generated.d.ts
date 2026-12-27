// What the target generates for a project, for the modules here to check
// against: the start of `internal.js`, and what it imports from `runtime.js`.

export declare const baseLocale: string;
export declare const getLocale: () => string;
export declare const getTimeZone: () => string | undefined;
export declare const isLocale: (value: unknown) => value is string;
export declare const registerLoader: (load: (locale: string) => Promise<void> | undefined) => void;

/** The directions of the project's locales that aren't `ltr`. */
export declare const dirs: Readonly<Record<string, "ltr" | "rtl">>;
/** The locales each locale falls back to. */
export declare const chains: Readonly<Record<string, ReadonlyArray<string>>>;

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
  | { readonly type: "bidiIsolation"; readonly value: "\u2066" | "\u2067" | "\u2068" | "\u2069" }
  | {
      readonly type: "string" | "number" | "datetime";
      readonly value: string;
      readonly parts: ReadonlyArray<{ readonly type: string; readonly value: string }>;
      readonly locale: string;
      readonly dir?: "ltr" | "rtl";
      readonly id?: string;
    };

export interface MessageOptions {
  readonly locale?: string;
  readonly bidiIsolation?: "default" | "none";
}

export interface Message<P, M extends string = never> {
  (params: P, options?: MessageOptions): string;
  parts(params: P, options?: MessageOptions): Array<Part<M>>;
}
