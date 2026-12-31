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
export const own = (options: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(options, key);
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
const memo = <A>(match: Memo | undefined, key: string, make: () => A): A => {
  if (match === undefined) return make();
  if (!own(match, key)) match[key] = make();
  return match[key] as A;
};
/** A call site's memo for a locale. */
const memoOf = (memos: Record<string, Memo>, line: string): Memo =>
  memos[line] || (memos[line] = {});
const numberFormat = /* @__PURE__ */ cached(
  (line: string, numberFormatOptions: Intl.NumberFormatOptions) =>
    new Intl.NumberFormat(line, numberFormatOptions),
);
const pluralRules = /* @__PURE__ */ cached(
  (line: string, pluralRulesOptions: Intl.PluralRulesOptions) =>
    new Intl.PluralRules(line, pluralRulesOptions),
);
const dateTimeFormat = /* @__PURE__ */ cached(
  (line: string, dateTimeFormatOptions: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(line, dateTimeFormatOptions),
);
const listFormat = /* @__PURE__ */ cached(
  (line: string, listFormatOptions: Intl.ListFormatOptions) =>
    new Intl.ListFormat(line, listFormatOptions),
);
const relativeTimeFormat = /* @__PURE__ */ cached(
  (line: string, formatOptions: Intl.RelativeTimeFormatOptions) =>
    new Intl.RelativeTimeFormat(line, formatOptions),
);

const merge = <A extends object, B extends object>(firstValue: A, secondValue: B): A & B =>
  Object.assign({}, firstValue, secondValue);
const pick = <A extends object, K extends string>(value: A, keys: ReadonlyArray<K>) => {
  const bag: Bag = {};
  for (const key of keys) if (own(value, key)) bag[key] = (value as Bag)[key];
  return bag as Pick<A, K & keyof A>;
};
const omit = <A extends object, K extends string>(value: A, keys: ReadonlyArray<K>) => {
  const bag: Bag = {};
  for (const key of Object.keys(value))
    if (!(keys as ReadonlyArray<string>).includes(key)) bag[key] = (value as Bag)[key];
  return bag as Omit<A, K>;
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
export const $param = (context: Context, params: Params, name: string): Value => {
  // Names compare after NFC, as the reference's do.
  const key = own(params, name)
    ? name
    : Object.keys(params).find((value) => value.normalize("NFC") === name);
  if (key === undefined) return { fb: "$" + name };
  const raw = params[key];
  if (typeof raw === "number" && Number.isFinite(raw))
    return nv(
      context,
      "number",
      raw,
      {},
      NONE,
      "plural",
      undefined,
      undefined,
      memoOf(plain, context.l),
    );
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
export const $s = (context: Context, params: Params, name: string): string => {
  const key = own(params, name)
    ? name
    : Object.keys(params).find((innerKey) => innerKey.normalize("NFC") === name);
  const raw = key === undefined ? undefined : params[key];
  let dir: Dir = "auto";
  let type: "string" | "number" = "string";
  let value: string | undefined;
  let parts: Array<IntlPart> = [];
  if (key === undefined) value = undefined;
  else if (typeof raw === "string") value = raw;
  else if (typeof raw === "number" && Number.isFinite(raw)) {
    const line = context.l;
    const format = memo(memoOf(plain, line), "n", () => numberFormat(line, NONE));
    if (format !== undefined) {
      dir = context.d;
      type = "number";
      if (context.s) value = format.format(raw).trim();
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
  if (context.s)
    return isolated(context, dir, false, value === undefined ? "{$" + name + "}" : value);
  const part: Part =
    value === undefined
      ? { type: "fallback", source: "$" + name }
      : { type, value, parts, locale: context.l };
  // Spelled out rather than through 'isolatedParts', which keeps V8 inlining the string path.
  return $q(
    context,
    !context.b || (dir === "ltr" && context.d === "ltr")
      ? [part]
      : [{ type: "bidiIsolation", value: isolates[dir] }, part, POP],
  );
};

/**
 * Patterns are concatenated in both modes. On the parts path each
 * placeholder's parts wait in 'c.q', and the string marks where they go with
 * U+FFFF, which the compiler keeps out of inline text.
 */
const query = "\uffff";

/** Parts in a pattern: nothing on the string path, else queued at a mark. */
export const $q = (context: Context, parts: Parts): string => {
  if (context.s) return "";
  context.q.push(parts);
  return query;
};

/** Text that can't go inline in a pattern's concatenation: itself, or a text part queued at a mark. */
export const $t = (context: Context, value: string): string =>
  context.s ? value : $q(context, [{ type: "text", value }]);

/** A pattern's parts: its text between the marks, and the parts queued for each. */
const unqueue = (context: Context, out: string): Parts => {
  const parts: Parts = [];
  let from = 0;
  for (const queued of context.q) {
    const at = out.indexOf(query, from);
    if (at > from) parts.push({ type: "text", value: out.slice(from, at) });
    for (const part of queued) parts.push(part);
    from = at + 1;
  }
  if (from < out.length) parts.push({ type: "text", value: out.slice(from) });
  return parts;
};

/** A declared variable's value: one that fell back falls back to its own name. */
export const $bind = (value: Value, source: string): Value =>
  value.fb === undefined ? value : { fb: source };

/** The operand a fallback value passes to a function. */
const FB_ARG: Resolved = { t: "string", v: undefined, o: {}, d: "auto" };

const optionValue = (option: Option): unknown =>
  option[0] ? option[1] : option[1].fb === undefined ? option[1].v : undefined;

const argOf = (operand: Value | undefined): Resolved | undefined =>
  operand === undefined ? undefined : operand.fb === undefined ? operand : FB_ARG;
const dirOf = (data: unknown): Dir | undefined =>
  data === "ltr" || data === "rtl" || data === "auto" ? data : undefined;

/** A function's value, given 'u:dir' and 'u:id'; 'r' made it, so it is the caller's to change. */
const annotate = (
  value: Resolved | undefined,
  source: string,
  dir: Dir | undefined,
  id: unknown,
): Value => {
  if (value === undefined) return { fb: source };
  value.i = dir !== undefined;
  if (dir !== undefined) value.d = dir;
  if (typeof id === "string") value.id = id;
  return value;
};

/** Calls a function: decodes its operand and options as the reference does, then annotates. */
export const $call = (
  context: Context,
  def: Def | undefined,
  operand: Value | undefined,
  options: Options,
  source: string,
  dir?: Option,
  id?: Option,
): Value => {
  if (def === undefined) return { fb: source };
  const arg = argOf(operand);
  const item = def.a(arg === undefined ? undefined : arg.v);
  if (item === NO) return { fb: source };
  const [bag, rejected] = decode(def, arg, options);
  return annotate(
    def.r(context, item, bag, rejected, arg),
    source,
    dirOf(valueOf(dir)),
    valueOf(id),
  );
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
  for (const key of Object.keys(options)) {
    const option = options[key]!;
    if (option[0] || option[1].fb === undefined) given[key] = [option[0], optionValue(option)];
  }
  const explicit = Object.keys(given).filter((key) => own(def.o, key));
  const candidates: Array<readonly [name: string, literal: 0 | 1, value: unknown]> = [];
  if (arg !== undefined)
    for (const key of def.i || Object.keys(def.o))
      if (own(arg.o, key) && !explicit.includes(key)) candidates.push([key, 0, arg.o[key]]);
  for (const key of explicit) candidates.push([key, ...given[key]!]);
  const bag: Bag = {};
  const rejected: Array<string> = [];
  for (const [key, literal, value] of candidates) {
    const decoded =
      def.l !== undefined && def.l.includes(key) && !literal ? NO : def.o[key]!(value);
    if (decoded === NO) rejected.push(key);
    else bag[key] = decoded;
  }
  return [bag, rejected];
};

/**
 * A call site of a default function whose options are all literals and whose
 * operand carries no options of its own: its options decoded once, and its
 * formatters kept for each locale. It calls the function as '$call' would.
 */
export const $site = (def: Def, options: Options, dir?: Option, id?: Option): Site => {
  const bag: Bag = {};
  const rejected: Array<string> = [];
  for (const key of Object.keys(options))
    if (own(def.o, key)) {
      const decoded = def.o[key]!(options[key]![1]);
      if (decoded === NO) rejected.push(key);
      else bag[key] = decoded;
    }
  const dirOfResult = dirOf(dir && dir[1]);
  const item = id && id[1];
  const memos: Record<string, Memo> = Object.create(null);
  return (context, operand, source) => {
    const arg = argOf(operand);
    const value = def.a(arg === undefined ? undefined : arg.v);
    return value === NO
      ? { fb: source }
      : annotate(
          def.r(context, value, bag, rejected, arg, memoOf(memos, context.l)),
          source,
          dirOfResult,
          item,
        );
  };
};

/** A placeholder: its string, isolated by the default bidi strategy, or else its parts, queued. */
export const $ph = (context: Context, innerValue: Value, source: string): string => {
  let ok = false;
  let value: string | undefined;
  let formatted: Formatted | undefined;
  if (innerValue.fb === undefined) {
    if (context.s && innerValue.g)
      ok = (value = innerValue.f!(true) as string | undefined) !== undefined;
    else if (
      innerValue.f !== undefined &&
      (formatted = innerValue.f() as Formatted | undefined) !== undefined
    ) {
      ok = true;
      value = formatted.value;
    }
  }
  const { d: dir, i: flag } = ok ? (innerValue as Resolved) : FB_ARG;
  const fb = innerValue.fb === undefined ? source : innerValue.fb;
  if (context.s) return isolated(context, dir, flag, ok ? value! : "{" + fb + "}");
  if (!ok) return $q(context, isolatedParts(context, dir, flag, { type: "fallback", source: fb }));
  const { type, parts } = formatted!;
  const { id } = innerValue as Resolved;
  const part = { type, value, parts: parts || [], locale: context.l } as Mutable<FormattedPart>;
  if (flag && dir !== "auto") part.dir = dir;
  if (id !== undefined) part.id = id;
  return $q(context, isolatedParts(context, dir, flag, part));
};

/** Whether a placeholder goes without isolates: none asked for, or LTR in LTR text. */
const bare = (context: Context, dir: Dir, flag: boolean | undefined): boolean =>
  !context.b || (dir === "ltr" && context.d === "ltr" && !flag);
const isolated = (context: Context, dir: Dir, flag: boolean | undefined, state: string): string =>
  bare(context, dir, flag) ? state : isolates[dir] + state + POP.value;
const isolatedParts = (context: Context, dir: Dir, flag: boolean | undefined, part: Part): Parts =>
  bare(context, dir, flag) ? [part] : [{ type: "bidiIsolation", value: isolates[dir] }, part, POP];

/** A markup placeholder. */
export const $mk = (
  kind: "open" | "close" | "standalone",
  name: string,
  options: Options,
  id?: Option,
): Parts => {
  const resolved: Bag = {};
  for (const key of Object.keys(options)) {
    const option = options[key]!;
    if (option[0] || option[1].fb === undefined) resolved[key] = optionValue(option);
  }
  const part: Mutable<Part & { readonly type: "markup" }> = {
    type: "markup",
    kind,
    name,
    options: resolved,
  };
  const currentUndefined = id === undefined ? undefined : optionValue(id);
  if (typeof currentUndefined === "string") part.id = currentUndefined;
  return [part];
};

/** Selects on a value: the first matching case whose plan matches, then the '*' case. */
export const $sw = (
  value: Value,
  keys: ReadonlyArray<string>,
  cases: ReadonlyArray<() => string | undefined>,
  otherwise?: () => string | undefined,
): string | undefined => {
  const matched = value.fb === undefined && value.s !== undefined ? value.s(keys) : undefined;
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
  line: string,
  data: "ltr" | "rtl",
  flag: boolean,
  params: Params | undefined,
  options: MessageOptions | undefined,
): string | Parts => {
  const context: Context = {
    l: line,
    d: data,
    b: options === undefined || options.bidiIsolation !== "none",
    s: flag,
    q: [],
  };
  // Nothing matched: an empty pattern.
  const out = impl(context, params === undefined ? {} : params) || "";
  return flag ? out : unqueue(context, out);
};

/**
 * The locale whose implementation serves 'l': itself, else the first along its chain that has one, else the base locale.
 *
 * @internal
 */
export const resolve = (impls: object, line: string): string => {
  if (own(impls, line)) return line;
  if (own(chains, line)) for (const field of chains[line]!) if (own(impls, field)) return field;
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
  const at = (flag: boolean, params: Params | undefined, options: MessageOptions | undefined) => {
    const requested =
      options === undefined || options.locale === undefined ? getLocale() : options.locale;
    const currentRequested = isLocale(requested) ? requested : baseLocale;
    const field =
      formats !== undefined && own(formats, currentRequested)
        ? formats[currentRequested]!
        : currentRequested;
    return run(
      impl(resolve(locales, currentRequested)),
      field,
      own(dirs, field) ? dirs[field]! : "ltr",
      flag,
      params,
      options,
    );
  };
  const format = (params?: Params, options?: MessageOptions) => at(true, params, options);
  format.parts = (params?: Params, options?: MessageOptions) => at(false, params, options);
  return format as Message<P, M>;
};

/** A message with every locale's implementation inlined. */
export const $message = <P, M extends string>(
  impls: Readonly<Record<string, Impl>>,
  formats?: Readonly<Record<string, string>>,
): Message<P, M> => messageOf(impls, (line) => impls[line]!, formats);

const numberLiteral = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][-+]?\d+)?$/;
const numeric = (value: unknown): number | typeof NO => {
  const currentNaN =
    typeof value === "number"
      ? value
      : typeof value === "string" && numberLiteral.test(value)
        ? Number(value)
        : NaN;
  return Number.isFinite(currentNaN) ? currentNaN : NO;
};
const oneOf =
  <const A extends ReadonlyArray<string>>(...values: A) =>
  (value: unknown): A[number] | typeof NO =>
    values.includes(value as string) ? (value as A[number]) : NO;
const digits = (value: unknown): number | typeof NO =>
  typeof value === "number"
    ? Number.isInteger(value) && value >= 0 && value <= 99
      ? value
      : NO
    : typeof value === "string" && /^(?:0|[1-9]\d?)$/.test(value)
      ? Number(value)
      : NO;
const bool = (value: unknown): boolean | typeof NO =>
  typeof value === "boolean" ? value : value === "true" ? true : value === "false" ? false : NO;
const str = (value: unknown): string | typeof NO => (typeof value === "string" ? value : NO);
const matching =
  (pattern: RegExp) =>
  (value: unknown): string | typeof NO =>
    typeof value === "string" && pattern.test(value) ? value : NO;
const increments = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000];
const increment = (value: unknown): number | typeof NO => {
  const numberResult = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  return increments.includes(numberResult as number) ? (numberResult as number) : NO;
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

const intlOptions = (decoded: NumberOptions): Intl.NumberFormatOptions => {
  const bag = omit(decoded, ["useGrouping"]) as Bag;
  if (decoded.useGrouping !== undefined)
    bag.useGrouping = decoded.useGrouping === "never" ? false : decoded.useGrouping;
  return bag;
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
  context: Context,
  fmt: Intl.NumberFormatOptions,
  mode: Mode,
  value: number,
  keys: ReadonlyArray<string>,
  match: Memo | undefined,
): ReadonlyArray<string> | undefined => {
  let exact: string;
  if (
    Number.isInteger(value) &&
    digitOptions.every((digitOption) => (fmt as Bag)[digitOption] === undefined)
  )
    exact = String(Number.isSafeInteger(value) ? value : BigInt(value));
  else {
    const format = memo(match, "e", () =>
      numberFormat("en", { ...pick(fmt, exactOptions), useGrouping: false }),
    );
    if (format === undefined) return undefined;
    exact = format.format(value);
  }
  let rule = "";
  if (mode !== "exact") {
    const type = mode === "ordinal" ? "ordinal" : "cardinal";
    const rules = memo(match, type, () => pluralRules(context.l, { ...fmt, type }));
    if (rules === undefined) return undefined;
    rule = rules.select(value);
  }
  return keys
    .filter((key) => numberLiteral.test(key) && key === exact)
    .concat(keys.filter((key) => keywords.includes(key) && key === rule));
};

/** A number's value; 'm' is its call site's memo when 'fmt' is the same at every call. */
const nv = (
  context: Context,
  target: string,
  amount: number,
  bag: Bag,
  fmt: Intl.NumberFormatOptions,
  mode: Mode | undefined,
  selected: number | undefined,
  hide: ((part: IntlPart) => boolean) | undefined,
  match: Memo | undefined,
): Resolved => {
  // With 's', the string alone, which 'g' says it gives.
  const formatted = (flag?: boolean) => {
    const format = memo(match, "n", () => numberFormat(context.l, fmt));
    if (format === undefined) return undefined;
    if (flag && hide === undefined) return format.format(amount).trim();
    const parts = format.formatToParts(amount).filter((part) => hide === undefined || !hide(part));
    const value = parts
      .map((part) => part.value)
      .join("")
      .trim();
    return flag ? value : { type: "number", value, parts };
  };
  return {
    t: target,
    v: amount,
    o: bag,
    d: context.d,
    f: formatted,
    g: true,
    s:
      mode === undefined
        ? undefined
        : (keys) =>
            selectNumber(
              context,
              fmt,
              mode,
              selected === undefined ? amount : selected,
              keys,
              match,
            ),
  };
};

const modeOf = (
  options: { readonly select?: Mode | undefined },
  rejected: ReadonlyArray<string>,
): Mode | undefined => (rejected.includes("select") ? undefined : options.select || "plural");

export const $number: Def = {
  a: numeric,
  o: /* @__PURE__ */ merge({ select }, numberOptions),
  l: ["select"],
  r: (
    context,
    xValue: number,
    options: NumberOptions & { readonly select?: Mode },
    rejected,
    arg,
    match,
  ) =>
    nv(
      context,
      "number",
      xValue,
      options,
      intlOptions(omit(options, ["select"])),
      modeOf(options, rejected),
      undefined,
      undefined,
      match,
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
  r: (
    context,
    xValue: number,
    options: NumberOptions & { readonly select?: Mode },
    rejected,
    arg,
    match,
  ) =>
    nv(
      context,
      "integer",
      Math.trunc(xValue),
      options,
      { ...intlOptions(omit(options, ["select"])), maximumFractionDigits: 0 },
      modeOf(options, rejected),
      undefined,
      undefined,
      match,
    ),
};

const decodeAll = <O extends Readonly<Record<string, Decoder>>>(decoders: O, values: Bag) => {
  const bag: Bag = {};
  for (const key of Object.keys(decoders)) {
    const decoded = decoders[key]!(values[key]);
    if (decoded !== NO) bag[key] = decoded;
  }
  return bag as Decoded<O>;
};

export const $offset: Def = {
  a: numeric,
  o: { add: digits, subtract: digits },
  r: (
    context,
    xValue: number,
    options: { readonly add?: number; readonly subtract?: number },
    rejected,
    arg,
    match,
  ) => {
    if ((options.add === undefined) === (options.subtract === undefined)) return undefined;
    const delta = options.add === undefined ? -options.subtract! : options.add;
    const inherited = arg === undefined ? {} : arg.o;
    const integral = arg !== undefined && arg.t === "integer";
    const fmt = intlOptions(decodeAll(numberOptions, inherited));
    return nv(
      context,
      integral ? "integer" : "number",
      xValue + delta,
      inherited,
      integral ? { ...fmt, maximumFractionDigits: 0 } : fmt,
      own(inherited, "select") ? undefined : "plural",
      undefined,
      undefined,
      match,
    );
  },
};

const percentFormat = (decoded: NumberOptions): Intl.NumberFormatOptions => {
  const fmt: Intl.NumberFormatOptions = { ...intlOptions(decoded), style: "percent" };
  if (
    decoded.minimumSignificantDigits !== undefined ||
    decoded.maximumSignificantDigits !== undefined
  )
    return fmt;
  const minimum = decoded.minimumFractionDigits ?? 0;
  return {
    ...fmt,
    minimumFractionDigits: minimum,
    maximumFractionDigits: decoded.maximumFractionDigits ?? minimum,
  };
};

export const $percent: Def = {
  a: numeric,
  o: /* @__PURE__ */ omit(numberOptions, ["minimumIntegerDigits", "roundingIncrement"]),
  r: (context, xValue: number, decoded: NumberOptions, rejected, arg, match) =>
    nv(
      context,
      "percent",
      xValue,
      decoded,
      percentFormat(decoded),
      "plural",
      Number((xValue * 100).toPrecision(15)),
      undefined,
      match,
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
  (innerValue: unknown): Measured<K> | typeof NO => {
    const numericResult = numeric(innerValue);
    if (numericResult !== NO) return numericResult;
    if (typeof innerValue !== "object" || innerValue === null) return NO;
    const value = numeric((innerValue as Bag)["value"]);
    const by = unitOf((innerValue as Bag)[key]);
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
      fractionDigits: (value: unknown) => (value === "auto" ? value : digits(value)),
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
  r: (
    context,
    item: Measured<"currency">,
    currencyOptions: CurrencyOptions,
    rejected,
    arg,
    match,
  ) => {
    const isNumber = typeof item === "number";
    if (isNumber === (currencyOptions.currency === undefined)) return undefined;
    const code = (isNumber ? currencyOptions.currency! : item.currency).toUpperCase();
    const hidden = currencyOptions.currencyDisplay === "never";
    const fraction =
      typeof currencyOptions.fractionDigits === "number"
        ? currencyOptions.fractionDigits
        : undefined;
    return nv(
      context,
      "currency",
      isNumber ? item : item.value,
      { ...currencyOptions, currency: code },
      {
        ...intlOptions(omit(currencyOptions, ["currencyDisplay", "fractionDigits", "currency"])),
        style: "currency",
        currency: code,
        currencyDisplay: hidden ? undefined : currencyOptions.currencyDisplay,
        minimumFractionDigits: fraction,
        maximumFractionDigits: fraction,
      },
      undefined,
      undefined,
      hidden ? (part) => part.type === "currency" || isSeparator(part) : undefined,
      isNumber ? match : undefined,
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
    context,
    item: Measured<"unit">,
    options: NumberOptions & { readonly unit?: string; readonly usage?: string },
    rejected,
    arg,
    match,
  ) => {
    const isNumber = typeof item === "number";
    const measure = isNumber ? options.unit : item.unit;
    if (measure === undefined || options.usage !== undefined) return undefined;
    return nv(
      context,
      "unit",
      isNumber ? item : item.value,
      { ...options, unit: measure },
      { ...intlOptions(omit(options, ["unit", "usage"])), style: "unit", unit: measure },
      undefined,
      undefined,
      undefined,
      isNumber ? match : undefined,
    );
  },
};

export const $string: Def = {
  a: (value) =>
    value === undefined ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    typeof value === "bigint" ||
    (typeof value === "number" && Number.isFinite(value))
      ? value
      : NO,
  o: {},
  r: (context, item: string | number | boolean | bigint | undefined) => {
    const value = item === undefined ? "" : String(item);
    const key = value.normalize("NFC");
    return {
      t: "string",
      v: value,
      o: {},
      d: "auto",
      f: () => ({ type: "string", value }),
      s: (keys) => keys.filter((innerKey) => innerKey === key),
    };
  },
};

const dateTimeLiteral =
  /^(?!0000)\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))?)?$/;
const dateTimeOffset = /(Z|[+-]\d{2}:\d{2})$/;
const dateOf = (value: Instant["value"], input: boolean): Date => {
  const normalized =
    typeof value === "string" && !value.includes("T") ? value + "T00:00:00" : value;
  return new Date(
    input && typeof value === "string" && !dateTimeOffset.test(value)
      ? normalized + "Z"
      : normalized,
  );
};
interface Instant {
  readonly value: Date | number | string;
  readonly date: Date;
  /** The date a string without a zone names in UTC. */
  readonly inputDate: Date;
  readonly floating: boolean;
}

const instant = (value: unknown): Instant | typeof NO => {
  if (
    !(value instanceof Date) &&
    !(typeof value === "number" && Number.isFinite(value)) &&
    !(typeof value === "string" && dateTimeLiteral.test(value))
  )
    return NO;
  const date = dateOf(value, false);
  const floating = typeof value === "string" && !dateTimeOffset.test(value);
  const inputDate = floating ? dateOf(value, true) : date;
  return Number.isNaN(date.getTime()) || Number.isNaN(inputDate.getTime())
    ? NO
    : { value, date, inputDate, floating };
};
const inputTimeZone = (value: Instant["value"]): string => {
  if (typeof value !== "string") return "UTC";
  const zone = dateTimeOffset.exec(value)?.[1];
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
  context: Context,
  resolved: Instant,
  zoneOptions: ZoneOptions,
  fmt: DateTimeOptions,
  match: Memo | undefined,
): Resolved | undefined => {
  const input = zoneOptions.timeZone === "input";
  const local = getTimeZone();
  const zone = input
    ? inputTimeZone(resolved.value)
    : zoneOptions.timeZone === undefined
      ? local
      : zoneOptions.timeZone;
  const floating = resolved.floating && !input && local !== undefined;
  const date = input ? resolved.inputDate : resolved.date;
  const format = memo(
    match,
    zone === undefined || zone === zoneOptions.timeZone ? "n" : "n:" + zone,
    () =>
      dateTimeFormat(context.l, {
        ...fmt,
        timeZone: zone,
        calendar: zoneOptions.calendar,
        hour12: zoneOptions.hour12,
        timeZoneName: zoneOptions.timeZoneStyle,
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
    o: zoneOptions as Bag,
    d: context.d,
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
    context,
    item: Instant,
    options: ZoneOptions & {
      readonly dateFields?: string;
      readonly dateLength?: Length;
      readonly timePrecision?: "hour" | "minute" | "second";
    },
    rejected,
    arg,
    match,
  ) =>
    dateTime(
      context,
      item,
      options,
      {
        ...dateFormat(options.dateFields || "year-month-day", options.dateLength || "medium"),
        ...timeFormat(options.timePrecision || "minute"),
      },
      match,
    ),
};

export const $date: Def = {
  a: instant,
  o: { fields, length, timeZone: str, calendar },
  l: ["fields", "length"],
  i: ["timeZone", "calendar"],
  r: (
    context,
    item: Instant,
    options: ZoneOptions & { readonly fields?: string; readonly length?: Length },
    rejected,
    arg,
    match,
  ) =>
    dateTime(
      context,
      item,
      options,
      dateFormat(options.fields || "year-month-day", options.length || "medium"),
      match,
    ),
};

export const $time: Def = {
  a: instant,
  o: { precision, timeZoneStyle, hour12: bool, timeZone: str, calendar },
  l: ["precision", "timeZoneStyle"],
  i: ["timeZone", "calendar", "hour12"],
  r: (
    context,
    item: Instant,
    options: ZoneOptions & { readonly precision?: "hour" | "minute" | "second" },
    rejected,
    arg,
    match,
  ) => dateTime(context, item, options, timeFormat(options.precision || "minute"), match),
};

const style = oneOf("long", "short", "narrow");
const formatted = (target: string, parts: ReadonlyArray<IntlPart>): Formatted => ({
  type: target,
  value: parts.map((part) => part.value).join(""),
  parts,
});

/** Items that run the other way from a locale of each direction, by their first strong character. */
const against = {
  ltr: /^[^\p{L}\u061C\u200E\u200F]*(?=[\u0590-\u08FF\u200F\uFB1D-\uFDFF\uFE70-\uFEFF\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}])[\p{L}\u061C\u200F]/u,
  rtl: /^[^\p{L}\u061C\u200E\u200F]*(?![\u0590-\u08FF\u200F\uFB1D-\uFDFF\uFE70-\uFEFF\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}])[\p{L}\u200E]/u,
};

/** A list's parts, with each item that runs against the locale in an isolate. */
const isolateItems = (
  context: Context,
  parts: ReadonlyArray<IntlPart>,
): ReadonlyArray<IntlPart> => {
  const other = (part: IntlPart) => part.type === "element" && against[context.d].test(part.value);
  if (!context.b || parts.length < 2 || !parts.some(other)) return parts;
  const rtl = context.d === "rtl";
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
  a: (value) =>
    Array.isArray(value) && value.every((state) => typeof state === "string") ? value : NO,
  o: { type: oneOf("conjunction", "disjunction", "unit"), style },
  r: (context, inputs: ReadonlyArray<string>, bag) => ({
    t: "l10n:list",
    v: inputs,
    o: bag,
    d: "auto",
    f: () => {
      const format = listFormat(context.l, bag);
      return format === undefined
        ? undefined
        : formatted("l10n:list", isolateItems(context, format.formatToParts(inputs)));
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
    context,
    xValue: number,
    options: Intl.RelativeTimeFormatOptions & { readonly unit?: Intl.RelativeTimeFormatUnit },
  ) =>
    options.unit === undefined
      ? undefined
      : {
          t: "l10n:relativeTime",
          v: xValue,
          o: options as Bag,
          d: context.d,
          f: () => {
            const format = relativeTimeFormat(context.l, omit(options, ["unit"]));
            return format === undefined
              ? undefined
              : formatted("l10n:relativeTime", format.formatToParts(xValue, options.unit!));
          },
        },
};
