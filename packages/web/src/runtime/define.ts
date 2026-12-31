// Adapts a project's function definition to the shape of the defaults: a
// decoder that throws rejects its value, and a handler or method that throws
// makes the expression fall back.
import { getTimeZone } from "./timeZone";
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

const attempt = (transform: (value: unknown) => unknown) => (value: unknown) => {
  try {
    return transform(value);
  } catch {
    return NO;
  }
};
const guard = <A extends ReadonlyArray<unknown>, B>(transform: ((...args: A) => B) | undefined) =>
  typeof transform === "function"
    ? (...args: A) => {
        try {
          return transform(...args);
        } catch {
          return undefined;
        }
      }
    : undefined;
export const $define = (def: Definition): Def => {
  const innerOptions: Record<string, (value: unknown) => unknown> = {};
  const decoders = def.options || {};
  for (const key of Object.keys(decoders)) innerOptions[key] = attempt(decoders[key]!);
  return {
    a: attempt(def.operand || ((value) => value)),
    o: innerOptions,
    l: def.literal,
    i: def.inherit,
    r: (context, item, options, rejected, arg) => {
      let defined: Defined | undefined | null;
      try {
        defined = def.resolve({
          locale: context.l,
          dir: context.d,
          timeZone: getTimeZone(),
          operand: item,
          options,
          rejected,
          argument: arg === undefined ? undefined : { type: arg.t, value: arg.v, options: arg.o },
        });
      } catch {
        return undefined;
      }
      if (defined === undefined || defined === null) return undefined;
      return {
        t: defined.type,
        v: defined.value,
        o: defined.options || {},
        d: defined.dir || "auto",
        f: guard(defined.format),
        s: guard(defined.select),
      };
    },
  };
};
