// Adapts a project's function definition to the shape of the defaults: a
// decoder that throws rejects its value, and a handler or method that throws
// makes the expression fall back.
import { getTimeZone } from "./generated";
import { type Def, NO } from "./internal";

/** What a project's function resolves to. */
interface Defined {
  readonly type: string;
  readonly value: unknown;
  readonly options?: Record<string, unknown>;
  readonly dir?: "ltr" | "rtl" | "auto";
  readonly format?: () => { readonly type: string; readonly value: string };
  readonly select?: (keys: ReadonlyArray<string>) => ReadonlyArray<string>;
}

/** A project's function, as its source defines it. */
interface Definition {
  readonly operand?: (value: unknown) => unknown;
  readonly options?: Readonly<Record<string, (value: unknown) => unknown>>;
  readonly literal?: ReadonlyArray<string>;
  readonly inherit?: ReadonlyArray<string>;
  readonly resolve: (input: {
    readonly locale: string;
    readonly dir: "ltr" | "rtl";
    readonly timeZone: string | undefined;
    readonly operand: unknown;
    readonly options: Readonly<Record<string, unknown>>;
    readonly rejected: ReadonlyArray<string>;
    readonly argument:
      | {
          readonly type: string;
          readonly value: unknown;
          readonly options: Readonly<Record<string, unknown>>;
        }
      | undefined;
  }) => Defined | undefined | null;
}

const attempt = (f: (value: unknown) => unknown) => (v: unknown) => {
  try {
    return f(v);
  } catch {
    return NO;
  }
};
const guard = <A extends ReadonlyArray<unknown>, B>(f: ((...args: A) => B) | undefined) =>
  typeof f === "function"
    ? (...args: A) => {
        try {
          return f(...args);
        } catch {
          return undefined;
        }
      }
    : undefined;
export const $define = (def: Definition): Def => {
  const o: Record<string, (value: unknown) => unknown> = {};
  const decoders = def.options || {};
  for (const k of Object.keys(decoders)) o[k] = attempt(decoders[k]!);
  return {
    a: attempt(def.operand || ((v) => v)),
    o,
    l: def.literal,
    i: def.inherit,
    r: (c, x, options, rejected, arg) => {
      let v: Defined | undefined | null;
      try {
        v = def.resolve({
          locale: c.l,
          dir: c.d,
          timeZone: getTimeZone(),
          operand: x,
          options,
          rejected,
          argument: arg === undefined ? undefined : { type: arg.t, value: arg.v, options: arg.o },
        });
      } catch {
        return undefined;
      }
      if (v === undefined || v === null) return undefined;
      return {
        t: v.type,
        v: v.value,
        o: v.options || {},
        d: v.dir || "auto",
        f: guard(v.format),
        s: guard(v.select),
      };
    },
  };
};
