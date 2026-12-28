// `internal.js`: the MessageFormat 2 default functions and the helpers each
// message module calls, in plain JavaScript (ADR 0003). It mirrors the
// reference formatter's semantics; the equivalence tests hold the two together.
import { baseLocale, chains, dirs } from "./generated";
import { getLocale, isLocale } from "./locale";
import type { Message, MessageOptions, Part } from "./message";
import { getTimeZone } from "./timeZone";

type Dir = "ltr" | "rtl" | "auto";

export type Parts = Array<Part>;

/** One call's formatting: locale, its direction, whether it isolates, whether it wants a string, and the queue. */
export interface Context {
  readonly l: string;
  readonly d: "ltr" | "rtl";
  readonly b: boolean;
  readonly s: boolean;
  readonly q: Array<Parts>;
}

export type Params = Readonly<Record<string, unknown>>;

type Bag = Record<string, unknown>;

type IntlPart = { readonly type: string; readonly value: string };

interface Formatted {
  readonly type: string;
  readonly value: string;
  readonly parts?: ReadonlyArray<IntlPart>;
}

interface Resolved {
  readonly fb?: undefined;
  /** Its type, such as `number`. */
  readonly t: string;
  /** What it resolves to. */
  readonly v: unknown;
  /** The options it carries. */
  readonly o: Bag;
  d: Dir;
  /** Formats it; with an argument and `g`, to a string alone. */
  readonly f?: ((s?: boolean) => Formatted | string | undefined) | undefined;
  readonly g?: boolean;
  /** The keys it matches, best first. */
  readonly s?: ((keys: ReadonlyArray<string>) => ReadonlyArray<string> | undefined) | undefined;
  /** Whether `u:dir` set its direction. */
  i?: boolean;
  id?: string;
}

/** A value, or the source of one that fell back. */
export type Value = Resolved | { readonly fb: string };

/** An option: a literal, or a value. */
export type Option = readonly [0, Value] | readonly [1, string];
export type Options = Readonly<Record<string, Option>>;

type Memo = Record<string, unknown>;
type Decoder = (value: unknown) => unknown;

/** A function: its operand's decoder, its options', and how it resolves. */
export interface Def {
  readonly a: Decoder;
  readonly o: Readonly<Record<string, Decoder>>;
  /** The options that must be literals. */
  readonly l?: ReadonlyArray<string> | undefined;
  /** The options its operand passes on, all by default. */
  readonly i?: ReadonlyArray<string> | undefined;
  // A method, so a definition can say what its own decoders give.
  r(
    c: Context,
    x: unknown,
    o: Bag,
    rejected: ReadonlyArray<string>,
    arg: Resolved | undefined,
    m?: Memo,
  ): Resolved | undefined;
}

export type Site = (c: Context, operand: Value | undefined, source: string) => Value;

/** A message in one locale. */
export type Impl = (c: Context, p: Params) => string | undefined;

type FormattedPart = Part & { readonly type: "number" };

type Mutable<A> = { -readonly [K in keyof A]: A[K] };

/** @internal */
export const own = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);
/**
 * What a decoder gives for a value it rejects.
 *
 * @internal
 */
export const NO = /* @__PURE__ */ Symbol();
const NONE = {};
const plain: Record<string, Memo> = Object.create(null);
const POP: Part & { readonly type: "bidiIsolation" } = { type: "bidiIsolation", value: "⁩" };
const isolates = { ltr: "⁦", rtl: "⁧", auto: "⁨" } as const;

const cached = <O, F>(build: (locale: string, options: O) => F) => {
  const store = new Map<string, F>();
  return (locale: string, options: O): F | undefined => {
    const key = locale + "\u0000" + JSON.stringify(options);
    let found = store.get(key);
    if (found === undefined) {
      try {
        found = build(locale, options);
      } catch {
        return undefined;
      }
      store.set(key, found);
    }
    return found;
  };
};
/** A formatter kept in a call site's memo for its locale, or else in the shared cache. */
const memo = <A>(m: Memo | undefined, k: string, make: () => A): A => {
  if (m === undefined) return make();
  if (!own(m, k)) m[k] = make();
  return m[k] as A;
};
/** A call site's memo for a locale. */
const memoOf = (memos: Record<string, Memo>, l: string): Memo => memos[l] || (memos[l] = {});
const numberFormat = /* @__PURE__ */ cached(
  (l: string, o: Intl.NumberFormatOptions) => new Intl.NumberFormat(l, o),
);
const pluralRules = /* @__PURE__ */ cached(
  (l: string, o: Intl.PluralRulesOptions) => new Intl.PluralRules(l, o),
);
const dateTimeFormat = /* @__PURE__ */ cached(
  (l: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(l, o),
);
const listFormat = /* @__PURE__ */ cached(
  (l: string, o: Intl.ListFormatOptions) => new Intl.ListFormat(l, o),
);
const relativeTimeFormat = /* @__PURE__ */ cached(
  (l: string, o: Intl.RelativeTimeFormatOptions) => new Intl.RelativeTimeFormat(l, o),
);

const merge = <A extends object, B extends object>(a: A, b: B): A & B => Object.assign({}, a, b);
const pick = <A extends object, K extends string>(o: A, keys: ReadonlyArray<K>) => {
  const r: Bag = {};
  for (const k of keys) if (own(o, k)) r[k] = (o as Bag)[k];
  return r as Pick<A, K & keyof A>;
};
const omit = <A extends object, K extends string>(o: A, keys: ReadonlyArray<K>) => {
  const r: Bag = {};
  for (const k of Object.keys(o))
    if (!(keys as ReadonlyArray<string>).includes(k)) r[k] = (o as Bag)[k];
  return r as Omit<A, K>;
};

const text = (value: string, raw: unknown): Resolved => ({
  t: "string",
  v: raw,
  o: {},
  d: "auto",
  f: () => ({ type: "string", value }),
});

/** A literal operand. */
export const $lit = (value: string): Value => text(value, value);

/** A parameter: numbers read as ':number', other primitives as strings. */
export const $param = (c: Context, p: Params, name: string): Value => {
  // Names compare after NFC, as the reference's do.
  const key = own(p, name) ? name : Object.keys(p).find((k) => k.normalize("NFC") === name);
  if (key === undefined) return { fb: "$" + name };
  const raw = p[key];
  if (typeof raw === "number" && Number.isFinite(raw))
    return nv(c, "number", raw, {}, NONE, "plural", undefined, undefined, memoOf(plain, c.l));
  return typeof raw === "string" ||
    typeof raw === "number" ||
    typeof raw === "boolean" ||
    typeof raw === "bigint"
    ? text(String(raw), raw)
    : { t: "string", v: raw, o: {}, d: "auto" };
};

/**
 * A parameter's placeholder, read with no function: what '$ph' gives for
 * '$param', without the values that a function or selector would need.
 */
export const $s = (c: Context, p: Params, name: string): string => {
  const key = own(p, name) ? name : Object.keys(p).find((k) => k.normalize("NFC") === name);
  const raw = key === undefined ? undefined : p[key];
  let d: Dir = "auto";
  let type: "string" | "number" = "string";
  let value: string | undefined;
  let parts: Array<IntlPart> = [];
  if (key === undefined) value = undefined;
  else if (typeof raw === "string") value = raw;
  else if (typeof raw === "number" && Number.isFinite(raw)) {
    const l = c.l;
    const format = memo(memoOf(plain, l), "n", () => numberFormat(l, NONE));
    if (format !== undefined) {
      d = c.d;
      type = "number";
      if (c.s) value = format.format(raw).trim();
      else {
        parts = format.formatToParts(raw);
        value = parts
          .map((part) => part.value)
          .join("")
          .trim();
      }
    }
  } else if (typeof raw === "number" || typeof raw === "boolean" || typeof raw === "bigint")
    value = String(raw);
  if (c.s) return isolated(c, d, false, value === undefined ? "{$" + name + "}" : value);
  const part: Part =
    value === undefined
      ? { type: "fallback", source: "$" + name }
      : { type, value, parts, locale: c.l };
  // Spelled out rather than through 'isolatedParts', which keeps V8 inlining the string path.
  return $q(
    c,
    !c.b || (d === "ltr" && c.d === "ltr")
      ? [part]
      : [{ type: "bidiIsolation", value: isolates[d] }, part, POP],
  );
};

/**
 * Patterns are concatenated in both modes. On the parts path each
 * placeholder's parts wait in 'c.q', and the string marks where they go with
 * U+FFFF, which the compiler keeps out of inline text.
 */
const Q = "\uffff";

/** Parts in a pattern: nothing on the string path, else queued at a mark. */
export const $q = (c: Context, parts: Parts): string => {
  if (c.s) return "";
  c.q.push(parts);
  return Q;
};

/** Text that can't go inline in a pattern's concatenation: itself, or a text part queued at a mark. */
export const $t = (c: Context, value: string): string =>
  c.s ? value : $q(c, [{ type: "text", value }]);

/** A pattern's parts: its text between the marks, and the parts queued for each. */
const unqueue = (c: Context, out: string): Parts => {
  const parts: Parts = [];
  let from = 0;
  for (const queued of c.q) {
    const at = out.indexOf(Q, from);
    if (at > from) parts.push({ type: "text", value: out.slice(from, at) });
    for (const part of queued) parts.push(part);
    from = at + 1;
  }
  if (from < out.length) parts.push({ type: "text", value: out.slice(from) });
  return parts;
};

/** A declared variable's value: one that fell back falls back to its own name. */
export const $bind = (v: Value, source: string): Value => (v.fb === undefined ? v : { fb: source });

/** The operand a fallback value passes to a function. */
const FB_ARG: Resolved = { t: "string", v: undefined, o: {}, d: "auto" };

const optionValue = (option: Option): unknown =>
  option[0] ? option[1] : option[1].fb === undefined ? option[1].v : undefined;

const argOf = (operand: Value | undefined): Resolved | undefined =>
  operand === undefined ? undefined : operand.fb === undefined ? operand : FB_ARG;
const dirOf = (d: unknown): Dir | undefined =>
  d === "ltr" || d === "rtl" || d === "auto" ? d : undefined;

/** A function's value, given 'u:dir' and 'u:id'; 'r' made it, so it is the caller's to change. */
const annotate = (
  value: Resolved | undefined,
  source: string,
  d: Dir | undefined,
  id: unknown,
): Value => {
  if (value === undefined) return { fb: source };
  value.i = d !== undefined;
  if (d !== undefined) value.d = d;
  if (typeof id === "string") value.id = id;
  return value;
};

/** Calls a function: decodes its operand and options as the reference does, then annotates. */
export const $call = (
  c: Context,
  def: Def | undefined,
  operand: Value | undefined,
  options: Options,
  source: string,
  dir?: Option,
  id?: Option,
): Value => {
  if (def === undefined) return { fb: source };
  const arg = argOf(operand);
  const x = def.a(arg === undefined ? undefined : arg.v);
  if (x === NO) return { fb: source };
  const [o, rejected] = decode(def, arg, options);
  return annotate(def.r(c, x, o, rejected, arg), source, dirOf(valueOf(dir)), valueOf(id));
};

const valueOf = (option: Option | undefined): unknown =>
  option === undefined ? undefined : optionValue(option);

/** A function's options, from those given and those its operand carries, and the names it rejected. */
const decode = (
  def: Def,
  arg: Resolved | undefined,
  options: Options,
): readonly [Bag, ReadonlyArray<string>] => {
  const given: Record<string, readonly [literal: 0 | 1, value: unknown]> = {};
  for (const k of Object.keys(options)) {
    const option = options[k]!;
    if (option[0] || option[1].fb === undefined) given[k] = [option[0], optionValue(option)];
  }
  const explicit = Object.keys(given).filter((k) => own(def.o, k));
  const candidates: Array<readonly [name: string, literal: 0 | 1, value: unknown]> = [];
  if (arg !== undefined)
    for (const k of def.i || Object.keys(def.o))
      if (own(arg.o, k) && !explicit.includes(k)) candidates.push([k, 0, arg.o[k]]);
  for (const k of explicit) candidates.push([k, ...given[k]!]);
  const o: Bag = {};
  const rejected: Array<string> = [];
  for (const [k, literal, value] of candidates) {
    const decoded = def.l !== undefined && def.l.includes(k) && !literal ? NO : def.o[k]!(value);
    if (decoded === NO) rejected.push(k);
    else o[k] = decoded;
  }
  return [o, rejected];
};

/**
 * A call site of a default function whose options are all literals and whose
 * operand carries no options of its own: its options decoded once, and its
 * formatters kept for each locale. It calls the function as '$call' would.
 */
export const $site = (def: Def, options: Options, dir?: Option, id?: Option): Site => {
  const o: Bag = {};
  const rejected: Array<string> = [];
  for (const k of Object.keys(options))
    if (own(def.o, k)) {
      const decoded = def.o[k]!(options[k]![1]);
      if (decoded === NO) rejected.push(k);
      else o[k] = decoded;
    }
  const d = dirOf(dir && dir[1]);
  const i = id && id[1];
  const memos: Record<string, Memo> = Object.create(null);
  return (c, operand, source) => {
    const arg = argOf(operand);
    const x = def.a(arg === undefined ? undefined : arg.v);
    return x === NO
      ? { fb: source }
      : annotate(def.r(c, x, o, rejected, arg, memoOf(memos, c.l)), source, d, i);
  };
};

/** A placeholder: its string, isolated by the default bidi strategy, or else its parts, queued. */
export const $ph = (c: Context, v: Value, source: string): string => {
  let ok = false;
  let value: string | undefined;
  let formatted: Formatted | undefined;
  if (v.fb === undefined) {
    if (c.s && v.g) ok = (value = v.f!(true) as string | undefined) !== undefined;
    else if (v.f !== undefined && (formatted = v.f() as Formatted | undefined) !== undefined) {
      ok = true;
      value = formatted.value;
    }
  }
  const { d, i } = ok ? (v as Resolved) : FB_ARG;
  const fb = v.fb === undefined ? source : v.fb;
  if (c.s) return isolated(c, d, i, ok ? value! : "{" + fb + "}");
  if (!ok) return $q(c, isolatedParts(c, d, i, { type: "fallback", source: fb }));
  const { type, parts } = formatted!;
  const { id } = v as Resolved;
  const part = { type, value, parts: parts || [], locale: c.l } as Mutable<FormattedPart>;
  if (i && d !== "auto") part.dir = d;
  if (id !== undefined) part.id = id;
  return $q(c, isolatedParts(c, d, i, part));
};

/** Whether a placeholder goes without isolates: none asked for, or LTR in LTR text. */
const bare = (c: Context, d: Dir, i: boolean | undefined): boolean =>
  !c.b || (d === "ltr" && c.d === "ltr" && !i);
const isolated = (c: Context, d: Dir, i: boolean | undefined, s: string): string =>
  bare(c, d, i) ? s : isolates[d] + s + POP.value;
const isolatedParts = (c: Context, d: Dir, i: boolean | undefined, part: Part): Parts =>
  bare(c, d, i) ? [part] : [{ type: "bidiIsolation", value: isolates[d] }, part, POP];

/** A markup placeholder. */
export const $mk = (
  kind: "open" | "close" | "standalone",
  name: string,
  options: Options,
  id?: Option,
): Parts => {
  const resolved: Bag = {};
  for (const k of Object.keys(options)) {
    const option = options[k]!;
    if (option[0] || option[1].fb === undefined) resolved[k] = optionValue(option);
  }
  const part: Mutable<Part & { readonly type: "markup" }> = {
    type: "markup",
    kind,
    name,
    options: resolved,
  };
  const i = id === undefined ? undefined : optionValue(id);
  if (typeof i === "string") part.id = i;
  return [part];
};

/** Selects on a value: the first matching case whose plan matches, then the '*' case. */
export const $sw = (
  v: Value,
  keys: ReadonlyArray<string>,
  cases: ReadonlyArray<() => string | undefined>,
  otherwise?: () => string | undefined,
): string | undefined => {
  const matched = v.fb === undefined && v.s !== undefined ? v.s(keys) : undefined;
  if (matched !== undefined)
    for (const key of matched) {
      const found = cases[keys.indexOf(key)]!();
      if (found !== undefined) return found;
    }
  return otherwise === undefined ? undefined : otherwise();
};

/** The first plan that matches. */
export const $ch = (plans: ReadonlyArray<() => string | undefined>): string | undefined => {
  for (const plan of plans) {
    const found = plan();
    if (found !== undefined) return found;
  }
  return undefined;
};

/**
 * Formats with one locale's implementation: its string when 's', else its parts.
 *
 * @internal
 */
export const run = (
  impl: Impl,
  l: string,
  d: "ltr" | "rtl",
  s: boolean,
  params: Params | undefined,
  options: MessageOptions | undefined,
): string | Parts => {
  const c: Context = {
    l,
    d,
    b: options === undefined || options.bidiIsolation !== "none",
    s,
    q: [],
  };
  // Nothing matched: an empty pattern.
  const out = impl(c, params === undefined ? {} : params) || "";
  return s ? out : unqueue(c, out);
};

/**
 * The locale whose implementation serves 'l': itself, else the first along its chain that has one, else the base locale.
 *
 * @internal
 */
export const resolve = (impls: object, l: string): string => {
  if (own(impls, l)) return l;
  if (own(chains, l)) for (const f of chains[l]!) if (own(impls, f)) return f;
  return baseLocale;
};

/**
 * A message over its locales: called for its string, or through '.parts' for its parts.
 * 'formats' names the locale a locale's text formats in, where that isn't
 * the locale itself.
 *
 * @internal
 */
export const messageOf = <P, M extends string>(
  locales: object,
  impl: (locale: string) => Impl,
  formats?: Readonly<Record<string, string>>,
): Message<P, M> => {
  const at = (s: boolean, params: Params | undefined, options: MessageOptions | undefined) => {
    const requested =
      options === undefined || options.locale === undefined ? getLocale() : options.locale;
    const l = isLocale(requested) ? requested : baseLocale;
    const f = formats !== undefined && own(formats, l) ? formats[l]! : l;
    return run(impl(resolve(locales, l)), f, own(dirs, f) ? dirs[f]! : "ltr", s, params, options);
  };
  const format = (params?: Params, options?: MessageOptions) => at(true, params, options);
  format.parts = (params?: Params, options?: MessageOptions) => at(false, params, options);
  return format as Message<P, M>;
};

/** A message with every locale's implementation inlined. */
export const $message = <P, M extends string>(
  impls: Readonly<Record<string, Impl>>,
  formats?: Readonly<Record<string, string>>,
): Message<P, M> => messageOf(impls, (l) => impls[l]!, formats);

const numberLiteral = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][-+]?\d+)?$/;
const numeric = (v: unknown): number | typeof NO => {
  const n =
    typeof v === "number" ? v : typeof v === "string" && numberLiteral.test(v) ? Number(v) : NaN;
  return Number.isFinite(n) ? n : NO;
};
const oneOf =
  <const A extends ReadonlyArray<string>>(...values: A) =>
  (v: unknown): A[number] | typeof NO =>
    values.includes(v as string) ? (v as A[number]) : NO;
const digits = (v: unknown): number | typeof NO =>
  typeof v === "number"
    ? Number.isInteger(v) && v >= 0 && v <= 99
      ? v
      : NO
    : typeof v === "string" && /^(?:0|[1-9]\d?)$/.test(v)
      ? Number(v)
      : NO;
const bool = (v: unknown): boolean | typeof NO =>
  typeof v === "boolean" ? v : v === "true" ? true : v === "false" ? false : NO;
const str = (v: unknown): string | typeof NO => (typeof v === "string" ? v : NO);
const matching =
  (pattern: RegExp) =>
  (v: unknown): string | typeof NO =>
    typeof v === "string" && pattern.test(v) ? v : NO;
const increments = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000];
const increment = (v: unknown): number | typeof NO => {
  const n = typeof v === "string" && /^\d+$/.test(v) ? Number(v) : v;
  return increments.includes(n as number) ? (n as number) : NO;
};

const numberOptions = {
  signDisplay: oneOf("auto", "always", "exceptZero", "negative", "never"),
  useGrouping: oneOf("auto", "always", "never", "min2"),
  minimumIntegerDigits: digits,
  minimumFractionDigits: digits,
  maximumFractionDigits: digits,
  minimumSignificantDigits: digits,
  maximumSignificantDigits: digits,
  trailingZeroDisplay: oneOf("auto", "stripIfInteger"),
  roundingPriority: oneOf("auto", "morePrecision", "lessPrecision"),
  roundingIncrement: increment,
  roundingMode: oneOf(
    "ceil",
    "floor",
    "expand",
    "trunc",
    "halfCeil",
    "halfFloor",
    "halfExpand",
    "halfTrunc",
    "halfEven",
  ),
};
/** What a function's option decoders give, for those that are set. */
type Decoded<O> = {
  readonly [K in keyof O]?: O[K] extends (value: unknown) => infer A
    ? Exclude<A, typeof NO> | undefined
    : never;
};
type NumberOptions = Decoded<typeof numberOptions>;

const select = oneOf("plural", "ordinal", "exact");

const intlOptions = (o: NumberOptions): Intl.NumberFormatOptions => {
  const r = omit(o, ["useGrouping"]) as Bag;
  if (o.useGrouping !== undefined)
    r.useGrouping = o.useGrouping === "never" ? false : o.useGrouping;
  return r;
};

const keywords = ["zero", "one", "two", "few", "many", "other"];
const digitOptions: ReadonlyArray<string> = [
  "minimumIntegerDigits",
  "minimumFractionDigits",
  "minimumSignificantDigits",
  "maximumSignificantDigits",
];
const exactOptions = digitOptions.concat([
  "maximumFractionDigits",
  "roundingPriority",
  "roundingIncrement",
  "roundingMode",
  "trailingZeroDisplay",
]);

type Mode = "plural" | "ordinal" | "exact";

const selectNumber = (
  c: Context,
  fmt: Intl.NumberFormatOptions,
  mode: Mode,
  value: number,
  keys: ReadonlyArray<string>,
  m: Memo | undefined,
): ReadonlyArray<string> | undefined => {
  let exact: string;
  if (Number.isInteger(value) && digitOptions.every((k) => (fmt as Bag)[k] === undefined))
    exact = String(Number.isSafeInteger(value) ? value : BigInt(value));
  else {
    const format = memo(m, "e", () =>
      numberFormat("en", { ...pick(fmt, exactOptions), useGrouping: false }),
    );
    if (format === undefined) return undefined;
    exact = format.format(value);
  }
  let rule = "";
  if (mode !== "exact") {
    const type = mode === "ordinal" ? "ordinal" : "cardinal";
    const rules = memo(m, type, () => pluralRules(c.l, { ...fmt, type }));
    if (rules === undefined) return undefined;
    rule = rules.select(value);
  }
  return keys
    .filter((k) => numberLiteral.test(k) && k === exact)
    .concat(keys.filter((k) => keywords.includes(k) && k === rule));
};

/** A number's value; 'm' is its call site's memo when 'fmt' is the same at every call. */
const nv = (
  c: Context,
  t: string,
  v: number,
  o: Bag,
  fmt: Intl.NumberFormatOptions,
  mode: Mode | undefined,
  selected: number | undefined,
  hide: ((part: IntlPart) => boolean) | undefined,
  m: Memo | undefined,
): Resolved => {
  // With 's', the string alone, which 'g' says it gives.
  const formatted = (s?: boolean) => {
    const format = memo(m, "n", () => numberFormat(c.l, fmt));
    if (format === undefined) return undefined;
    if (s && hide === undefined) return format.format(v).trim();
    const parts = format.formatToParts(v).filter((part) => hide === undefined || !hide(part));
    const value = parts
      .map((part) => part.value)
      .join("")
      .trim();
    return s ? value : { type: "number", value, parts };
  };
  return {
    t,
    v,
    o,
    d: c.d,
    f: formatted,
    g: true,
    s:
      mode === undefined
        ? undefined
        : (keys) => selectNumber(c, fmt, mode, selected === undefined ? v : selected, keys, m),
  };
};

const modeOf = (
  o: { readonly select?: Mode | undefined },
  rejected: ReadonlyArray<string>,
): Mode | undefined => (rejected.includes("select") ? undefined : o.select || "plural");

export const $number: Def = {
  a: numeric,
  o: /* @__PURE__ */ merge({ select }, numberOptions),
  l: ["select"],
  r: (c, x: number, o: NumberOptions & { readonly select?: Mode }, rejected, arg, m) =>
    nv(
      c,
      "number",
      x,
      o,
      intlOptions(omit(o, ["select"])),
      modeOf(o, rejected),
      undefined,
      undefined,
      m,
    ),
};

export const $integer: Def = {
  a: numeric,
  o: /* @__PURE__ */ merge(
    { select },
    /* @__PURE__ */ pick(numberOptions, [
      "signDisplay",
      "useGrouping",
      "minimumIntegerDigits",
      "maximumSignificantDigits",
    ]),
  ),
  l: ["select"],
  r: (c, x: number, o: NumberOptions & { readonly select?: Mode }, rejected, arg, m) =>
    nv(
      c,
      "integer",
      Math.trunc(x),
      o,
      { ...intlOptions(omit(o, ["select"])), maximumFractionDigits: 0 },
      modeOf(o, rejected),
      undefined,
      undefined,
      m,
    ),
};

const decodeAll = <O extends Readonly<Record<string, Decoder>>>(decoders: O, values: Bag) => {
  const r: Bag = {};
  for (const k of Object.keys(decoders)) {
    const decoded = decoders[k]!(values[k]);
    if (decoded !== NO) r[k] = decoded;
  }
  return r as Decoded<O>;
};

export const $offset: Def = {
  a: numeric,
  o: { add: digits, subtract: digits },
  r: (c, x: number, o: { readonly add?: number; readonly subtract?: number }, rejected, arg, m) => {
    if ((o.add === undefined) === (o.subtract === undefined)) return undefined;
    const delta = o.add === undefined ? -o.subtract! : o.add;
    const inherited = arg === undefined ? {} : arg.o;
    const integral = arg !== undefined && arg.t === "integer";
    const fmt = intlOptions(decodeAll(numberOptions, inherited));
    return nv(
      c,
      integral ? "integer" : "number",
      x + delta,
      inherited,
      integral ? { ...fmt, maximumFractionDigits: 0 } : fmt,
      own(inherited, "select") ? undefined : "plural",
      undefined,
      undefined,
      m,
    );
  },
};

const percentFormat = (o: NumberOptions): Intl.NumberFormatOptions => {
  const fmt: Intl.NumberFormatOptions = { ...intlOptions(o), style: "percent" };
  if (o.minimumSignificantDigits !== undefined || o.maximumSignificantDigits !== undefined)
    return fmt;
  const minimum = o.minimumFractionDigits ?? 0;
  return {
    ...fmt,
    minimumFractionDigits: minimum,
    maximumFractionDigits: o.maximumFractionDigits ?? minimum,
  };
};

export const $percent: Def = {
  a: numeric,
  o: /* @__PURE__ */ omit(numberOptions, ["minimumIntegerDigits", "roundingIncrement"]),
  r: (c, x: number, o: NumberOptions, rejected, arg, m) =>
    nv(
      c,
      "percent",
      x,
      o,
      percentFormat(o),
      "plural",
      Number((x * 100).toPrecision(15)),
      undefined,
      m,
    ),
};

const currencyCode = matching(/^[A-Za-z]{3}$/);
const isSeparator = (part: IntlPart): boolean =>
  part.type === "literal" && /^[\s  ]*$/.test(part.value);

/** A number, or an object of one and what it measures. */
type Measured<K extends string> =
  | number
  | ({ readonly value: number } & Readonly<Record<K, string>>);

const measured =
  <K extends string>(key: K, unitOf: (v: unknown) => string | typeof NO) =>
  (v: unknown): Measured<K> | typeof NO => {
    const n = numeric(v);
    if (n !== NO) return n;
    if (typeof v !== "object" || v === null) return NO;
    const value = numeric((v as Bag)["value"]);
    const by = unitOf((v as Bag)[key]);
    return value === NO || by === NO ? NO : ({ value, [key]: by } as Measured<K>);
  };

type CurrencyOptions = NumberOptions & {
  readonly currency?: string;
  readonly currencySign?: "accounting" | "standard";
  readonly currencyDisplay?: "narrowSymbol" | "symbol" | "name" | "code" | "never";
  readonly fractionDigits?: number | "auto";
};

export const $currency: Def = {
  a: measured("currency", currencyCode),
  o: /* @__PURE__ */ merge(
    {
      currency: currencyCode,
      currencySign: oneOf("accounting", "standard"),
      currencyDisplay: oneOf("narrowSymbol", "symbol", "name", "code", "never"),
      fractionDigits: (v: unknown) => (v === "auto" ? v : digits(v)),
    },
    /* @__PURE__ */ pick(numberOptions, [
      "useGrouping",
      "minimumIntegerDigits",
      "minimumSignificantDigits",
      "maximumSignificantDigits",
      "trailingZeroDisplay",
      "roundingPriority",
      "roundingIncrement",
      "roundingMode",
    ]),
  ),
  r: (c, x: Measured<"currency">, o: CurrencyOptions, rejected, arg, m) => {
    const isNumber = typeof x === "number";
    if (isNumber === (o.currency === undefined)) return undefined;
    const code = (isNumber ? o.currency! : x.currency).toUpperCase();
    const hidden = o.currencyDisplay === "never";
    const fraction = typeof o.fractionDigits === "number" ? o.fractionDigits : undefined;
    return nv(
      c,
      "currency",
      isNumber ? x : x.value,
      { ...o, currency: code },
      {
        ...intlOptions(omit(o, ["currencyDisplay", "fractionDigits", "currency"])),
        style: "currency",
        currency: code,
        currencyDisplay: hidden ? undefined : o.currencyDisplay,
        minimumFractionDigits: fraction,
        maximumFractionDigits: fraction,
      },
      undefined,
      undefined,
      hidden ? (part) => part.type === "currency" || isSeparator(part) : undefined,
      isNumber ? m : undefined,
    );
  },
};

const unitIdentifier = matching(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

export const $unit: Def = {
  a: measured("unit", unitIdentifier),
  o: /* @__PURE__ */ merge(
    { unit: unitIdentifier, usage: str, unitDisplay: oneOf("short", "narrow", "long") },
    /* @__PURE__ */ omit(numberOptions, ["trailingZeroDisplay"]),
  ),
  r: (
    c,
    x: Measured<"unit">,
    o: NumberOptions & { readonly unit?: string; readonly usage?: string },
    rejected,
    arg,
    m,
  ) => {
    const isNumber = typeof x === "number";
    const measure = isNumber ? o.unit : x.unit;
    if (measure === undefined || o.usage !== undefined) return undefined;
    return nv(
      c,
      "unit",
      isNumber ? x : x.value,
      { ...o, unit: measure },
      { ...intlOptions(omit(o, ["unit", "usage"])), style: "unit", unit: measure },
      undefined,
      undefined,
      undefined,
      isNumber ? m : undefined,
    );
  },
};

export const $string: Def = {
  a: (v) =>
    v === undefined ||
    typeof v === "string" ||
    typeof v === "boolean" ||
    typeof v === "bigint" ||
    (typeof v === "number" && Number.isFinite(v))
      ? v
      : NO,
  o: {},
  r: (c, x: string | number | boolean | bigint | undefined) => {
    const value = x === undefined ? "" : String(x);
    const key = value.normalize("NFC");
    return {
      t: "string",
      v: value,
      o: {},
      d: "auto",
      f: () => ({ type: "string", value }),
      s: (keys) => keys.filter((k) => k === key),
    };
  },
};

const dateTimeLiteral =
  /^(?!0000)\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))?)?$/;
const dateTimeOffset = /(Z|[+-]\d{2}:\d{2})$/;
const dateOf = (v: Instant["value"], input: boolean): Date => {
  const normalized = typeof v === "string" && !v.includes("T") ? v + "T00:00:00" : v;
  return new Date(
    input && typeof v === "string" && !dateTimeOffset.test(v) ? normalized + "Z" : normalized,
  );
};
interface Instant {
  readonly value: Date | number | string;
  readonly date: Date;
  /** The date a string without a zone names in UTC. */
  readonly inputDate: Date;
  readonly floating: boolean;
}

const instant = (v: unknown): Instant | typeof NO => {
  if (
    !(v instanceof Date) &&
    !(typeof v === "number" && Number.isFinite(v)) &&
    !(typeof v === "string" && dateTimeLiteral.test(v))
  )
    return NO;
  const date = dateOf(v, false);
  const floating = typeof v === "string" && !dateTimeOffset.test(v);
  const inputDate = floating ? dateOf(v, true) : date;
  return Number.isNaN(date.getTime()) || Number.isNaN(inputDate.getTime())
    ? NO
    : { value: v, date, inputDate, floating };
};
const inputTimeZone = (v: Instant["value"]): string => {
  if (typeof v !== "string") return "UTC";
  const zone = dateTimeOffset.exec(v)?.[1];
  return zone === undefined || zone === "Z" ? "UTC" : zone;
};
const fields = oneOf(
  "weekday",
  "day-weekday",
  "month-day",
  "month-day-weekday",
  "year-month-day",
  "year-month-day-weekday",
);
const length = oneOf("long", "medium", "short");
const precision = oneOf("hour", "minute", "second");
const timeZoneStyle = oneOf("long", "short");
const calendar = matching(/^[a-z0-9]{3,8}(?:-[a-z0-9]{3,8})*$/);

type Length = "long" | "medium" | "short";

const dateFormat = (set: string, size: Length): DateTimeOptions => {
  const names = set.split("-");
  const has = (name: string) => names.includes(name);
  return {
    year: has("year") ? "numeric" : undefined,
    month: has("month")
      ? size === "short"
        ? "numeric"
        : size === "medium"
          ? "short"
          : "long"
      : undefined,
    day: has("day") ? "numeric" : undefined,
    weekday: has("weekday") ? (size === "long" ? "long" : "short") : undefined,
  };
};
const timeFormat = (size: "hour" | "minute" | "second"): DateTimeOptions => ({
  hour: "numeric",
  minute: size === "hour" ? undefined : "2-digit",
  second: size === "second" ? "2-digit" : undefined,
});

/** `Intl`'s options, any of which may be undefined. */
type DateTimeOptions = {
  [K in keyof Intl.DateTimeFormatOptions]: Intl.DateTimeFormatOptions[K] | undefined;
};

const clock = {
  calendar: "gregory",
  numberingSystem: "latn",
  hourCycle: "h23",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
} as const;
/** How far a zone's clock is ahead of UTC at a time, in milliseconds. */
const offsetAt = (zone: string, time: number): number => {
  const at: Record<string, number> = {};
  for (const part of dateTimeFormat("en", merge(clock, { timeZone: zone }))!.formatToParts(time))
    at[part.type] = Number(part.value);
  const wall = new Date(0);
  wall.setUTCFullYear(at["year"]!, at["month"]! - 1, at["day"]);
  wall.setUTCHours(at["hour"]!, at["minute"], at["second"]);
  return wall.getTime() - Math.floor(time / 1000) * 1000;
};
/**
 * When a zone's clock shows the time 'utc' shows in UTC: the first time if it
 * shows it twice, and as if the clock hadn't yet gone forward if it skips it.
 */
const inZone = (utc: number, zone: string): Date => {
  const before = utc - offsetAt(zone, utc - 864e5);
  const after = utc - offsetAt(zone, utc + 864e5);
  return new Date(
    before + offsetAt(zone, before) !== utc && after + offsetAt(zone, after) === utc
      ? after
      : before,
  );
};

interface ZoneOptions {
  readonly timeZone?: string;
  readonly calendar?: string;
  readonly hour12?: boolean;
  readonly timeZoneStyle?: "long" | "short";
}

const dateTime = (
  c: Context,
  resolved: Instant,
  o: ZoneOptions,
  fmt: DateTimeOptions,
  m: Memo | undefined,
): Resolved | undefined => {
  const input = o.timeZone === "input";
  const local = getTimeZone();
  const zone = input
    ? inputTimeZone(resolved.value)
    : o.timeZone === undefined
      ? local
      : o.timeZone;
  const floating = resolved.floating && !input && local !== undefined;
  const date = input ? resolved.inputDate : resolved.date;
  const format = memo(m, zone === undefined || zone === o.timeZone ? "n" : "n:" + zone, () =>
    dateTimeFormat(c.l, {
      ...fmt,
      timeZone: zone,
      calendar: o.calendar,
      hour12: o.hour12,
      timeZoneName: o.timeZoneStyle,
    }),
  );
  if (format === undefined) return undefined;
  const time =
    floating && dateTimeFormat("en", { timeZone: local }) !== undefined
      ? inZone(resolved.inputDate.getTime(), local)
      : date;
  // No string path: V8's format() writes U+202F as a space, and formatToParts() doesn't.
  return {
    t: "datetime",
    v: resolved.value,
    o: o as Bag,
    d: c.d,
    f: () => {
      const parts = format.formatToParts(time);
      return { type: "datetime", value: parts.map((part) => part.value).join(""), parts };
    },
  };
};

export const $datetime: Def = {
  a: instant,
  o: {
    dateFields: fields,
    dateLength: length,
    timePrecision: precision,
    timeZoneStyle,
    hour12: bool,
    timeZone: str,
    calendar,
  },
  l: ["dateFields", "dateLength", "timePrecision", "timeZoneStyle"],
  i: ["timeZone", "calendar", "hour12"],
  r: (
    c,
    x: Instant,
    o: ZoneOptions & {
      readonly dateFields?: string;
      readonly dateLength?: Length;
      readonly timePrecision?: "hour" | "minute" | "second";
    },
    rejected,
    arg,
    m,
  ) =>
    dateTime(
      c,
      x,
      o,
      {
        ...dateFormat(o.dateFields || "year-month-day", o.dateLength || "medium"),
        ...timeFormat(o.timePrecision || "minute"),
      },
      m,
    ),
};

export const $date: Def = {
  a: instant,
  o: { fields, length, timeZone: str, calendar },
  l: ["fields", "length"],
  i: ["timeZone", "calendar"],
  r: (
    c,
    x: Instant,
    o: ZoneOptions & { readonly fields?: string; readonly length?: Length },
    rejected,
    arg,
    m,
  ) => dateTime(c, x, o, dateFormat(o.fields || "year-month-day", o.length || "medium"), m),
};

export const $time: Def = {
  a: instant,
  o: { precision, timeZoneStyle, hour12: bool, timeZone: str, calendar },
  l: ["precision", "timeZoneStyle"],
  i: ["timeZone", "calendar", "hour12"],
  r: (
    c,
    x: Instant,
    o: ZoneOptions & { readonly precision?: "hour" | "minute" | "second" },
    rejected,
    arg,
    m,
  ) => dateTime(c, x, o, timeFormat(o.precision || "minute"), m),
};

const style = oneOf("long", "short", "narrow");
const formatted = (t: string, parts: ReadonlyArray<IntlPart>): Formatted => ({
  type: t,
  value: parts.map((part) => part.value).join(""),
  parts,
});

/** Items that run the other way from a locale of each direction, by their first strong character. */
const against = {
  ltr: /^[^\p{L}\u061C\u200E\u200F]*(?=[\u0590-\u08FF\u200F\uFB1D-\uFDFF\uFE70-\uFEFF\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}])[\p{L}\u061C\u200F]/u,
  rtl: /^[^\p{L}\u061C\u200E\u200F]*(?![\u0590-\u08FF\u200F\uFB1D-\uFDFF\uFE70-\uFEFF\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}])[\p{L}\u200E]/u,
};

/** A list's parts, with each item that runs against the locale in an isolate. */
const isolateItems = (c: Context, parts: ReadonlyArray<IntlPart>): ReadonlyArray<IntlPart> => {
  const other = (part: IntlPart) => part.type === "element" && against[c.d].test(part.value);
  if (!c.b || parts.length < 2 || !parts.some(other)) return parts;
  const rtl = c.d === "rtl";
  const open = { type: "bidiIsolation", value: isolates[rtl ? "ltr" : "rtl"] };
  const out: Array<IntlPart> = [];
  // Keeps the list the locale's way when only its isolated items have strong characters.
  if (rtl) out.push({ type: "literal", value: "\u200F" });
  for (const part of parts) {
    if (other(part)) out.push(open, part, POP);
    else out.push(part);
  }
  return out;
};

export const $l10n_list: Def = {
  a: (v) => (Array.isArray(v) && v.every((s) => typeof s === "string") ? v : NO),
  o: { type: oneOf("conjunction", "disjunction", "unit"), style },
  r: (c, x: ReadonlyArray<string>, o) => ({
    t: "l10n:list",
    v: x,
    o,
    d: "auto",
    f: () => {
      const format = listFormat(c.l, o);
      return format === undefined
        ? undefined
        : formatted("l10n:list", isolateItems(c, format.formatToParts(x)));
    },
  }),
};

export const $l10n_relativeTime: Def = {
  a: numeric,
  o: {
    unit: oneOf("year", "quarter", "month", "week", "day", "hour", "minute", "second"),
    numeric: oneOf("always", "auto"),
    style,
  },
  r: (
    c,
    x: number,
    o: Intl.RelativeTimeFormatOptions & { readonly unit?: Intl.RelativeTimeFormatUnit },
  ) =>
    o.unit === undefined
      ? undefined
      : {
          t: "l10n:relativeTime",
          v: x,
          o: o as Bag,
          d: c.d,
          f: () => {
            const format = relativeTimeFormat(c.l, omit(o, ["unit"]));
            return format === undefined
              ? undefined
              : formatted("l10n:relativeTime", format.formatToParts(x, o.unit!));
          },
        },
};
