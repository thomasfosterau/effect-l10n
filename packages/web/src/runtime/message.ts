import type { Locale } from "./generated";

/** How a message is formatted. */
export interface MessageOptions {
  /** The locale; the current one by default. */
  readonly locale?: Locale;
  /** `default` isolates placeholders with Unicode bidi controls. */
  readonly bidiIsolation?: "default" | "none";
}

/** A formatted part of a message, as `.parts()` returns it. `M` is its markup's names. */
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

/** A compiled message: call it for a string, or `.parts()` for rich text. */
export interface Message<P, M extends string = never> {
  (params: P, options?: MessageOptions): string;
  parts(params: P, options?: MessageOptions): Array<Part<M>>;
}
