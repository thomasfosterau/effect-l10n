// The emitted `internal.js`: the MessageFormat 2 default functions and the
// helpers each message module calls, in plain JavaScript (ADR 0003). It
// mirrors the reference formatter's semantics; the equivalence tests hold
// the two together.

import * as Arr from "effect/Array";
import * as R from "effect/Record";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import type { Chains } from "./fallback";

const Json = Schema.fromJsonString(Schema.Unknown);

/** How a message's locales are laid out: inlined in its module, a module each, or a tree per locale. */
export type Layout = "inline" | "split" | "perLocale";

/** Whether placeholders are wrapped in Unicode isolates when a call doesn't set `bidiIsolation`. */
export type BidiIsolation = "default" | "none";

/** Plain-JavaScript source with no backticks or interpolation, emitted verbatim. */
const helpers = String.raw`const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const NO = {};
const NONE = {};
const plain = Object.create(null);
const POP = { type: "bidiIsolation", value: "⁩" };
const isolates = { ltr: "⁦", rtl: "⁧", auto: "⁨" };

const cached = (build) => {
  const store = new Map();
  return (locale, options) => {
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
const memo = (m, k, make) => {
  if (m === undefined) return make();
  if (!own(m, k)) m[k] = make();
  return m[k];
};
/** A call site's memo for a locale. */
const memoOf = (memos, l) => memos[l] || (memos[l] = {});
const numberFormat = /* @__PURE__ */ cached((l, o) => new Intl.NumberFormat(l, o));
const pluralRules = /* @__PURE__ */ cached((l, o) => new Intl.PluralRules(l, o));
const dateTimeFormat = /* @__PURE__ */ cached((l, o) => new Intl.DateTimeFormat(l, o));
const listFormat = /* @__PURE__ */ cached((l, o) => new Intl.ListFormat(l, o));
const relativeTimeFormat = /* @__PURE__ */ cached((l, o) => new Intl.RelativeTimeFormat(l, o));

const merge = (a, b) => Object.assign({}, a, b);
const pick = (o, keys) => {
  const r = {};
  for (const k of keys) if (own(o, k)) r[k] = o[k];
  return r;
};
const omit = (o, keys) => {
  const r = {};
  for (const k of Object.keys(o)) if (!keys.includes(k)) r[k] = o[k];
  return r;
};

const text = (value, raw) => ({
  t: "string",
  v: raw,
  o: {},
  d: "auto",
  f: () => ({ type: "string", value }),
});

/** A literal operand. */
export const $lit = (value) => text(value, value);

/** A parameter: numbers read as ':number', other primitives as strings. */
export const $param = (c, p, name) => {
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
export const $s = (c, p, name) => {
  const key = own(p, name) ? name : Object.keys(p).find((k) => k.normalize("NFC") === name);
  const raw = key === undefined ? undefined : p[key];
  let d = "auto";
  let type = "string";
  let value;
  let parts = [];
  if (key === undefined);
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
        value = parts.map((part) => part.value).join("").trim();
      }
    }
  } else if (typeof raw === "number" || typeof raw === "boolean" || typeof raw === "bigint") value = String(raw);
  if (c.s) return isolated(c, d, false, value === undefined ? "{$" + name + "}" : value);
  const part = value === undefined ? { type: "fallback", source: "$" + name } : { type, value, parts, locale: c.l };
  // Spelled out rather than through 'isolatedParts', which keeps V8 inlining the string path.
  return $q(c, !c.b || (d === "ltr" && c.d === "ltr") ? [part] : [{ type: "bidiIsolation", value: isolates[d] }, part, POP]);
};

/**
 * Patterns are concatenated in both modes. On the parts path each
 * placeholder's parts wait in 'c.q', and the string marks where they go with
 * U+FFFF, which the compiler keeps out of inline text.
 */
const Q = "\uffff";

/** Parts in a pattern: nothing on the string path, else queued at a mark. */
export const $q = (c, parts) => {
  if (c.s) return "";
  c.q.push(parts);
  return Q;
};

/** Text that can't go inline in a pattern's concatenation: itself, or a text part queued at a mark. */
export const $t = (c, value) => (c.s ? value : $q(c, [{ type: "text", value }]));

/** A pattern's parts: its text between the marks, and the parts queued for each. */
const unqueue = (c, out) => {
  const parts = [];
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
export const $bind = (v, source) => (v.fb === undefined ? v : { fb: source });

/** The operand a fallback value passes to a function. */
const FB_ARG = { t: "string", v: undefined, o: {}, d: "auto" };

const optionValue = (option) =>
  option[0] ? option[1] : option[1].fb === undefined ? option[1].v : undefined;

const argOf = (operand) => (operand === undefined ? undefined : operand.fb === undefined ? operand : FB_ARG);
const dirOf = (d) => (d === "ltr" || d === "rtl" || d === "auto" ? d : undefined);

/** A function's value, given 'u:dir' and 'u:id'; 'r' made it, so it is the caller's to change. */
const annotate = (value, source, d, id) => {
  if (value === undefined) return { fb: source };
  value.i = d !== undefined;
  if (d !== undefined) value.d = d;
  if (typeof id === "string") value.id = id;
  return value;
};

/** Calls a function: decodes its operand and options as the reference does, then annotates. */
export const $call = (c, def, operand, options, source, dir, id) => {
  if (def === undefined) return { fb: source };
  const arg = argOf(operand);
  const x = def.a(arg === undefined ? undefined : arg.v);
  if (x === NO) return { fb: source };
  const [o, rejected] = decode(def, arg, options);
  return annotate(def.r(c, x, o, rejected, arg), source, dirOf(valueOf(dir)), valueOf(id));
};

const valueOf = (option) => (option === undefined ? undefined : optionValue(option));

/** A function's options, from those given and those its operand carries, and the names it rejected. */
const decode = (def, arg, options) => {
  const given = {};
  for (const k of Object.keys(options)) {
    const option = options[k];
    if (option[0] || option[1].fb === undefined) given[k] = [option[0], optionValue(option)];
  }
  const explicit = Object.keys(given).filter((k) => own(def.o, k));
  const candidates = [];
  if (arg !== undefined)
    for (const k of def.i || Object.keys(def.o))
      if (own(arg.o, k) && !explicit.includes(k)) candidates.push([k, false, arg.o[k]]);
  for (const k of explicit) candidates.push([k, given[k][0], given[k][1]]);
  const o = {};
  const rejected = [];
  for (const [k, literal, value] of candidates) {
    const decoded = def.l !== undefined && def.l.includes(k) && !literal ? NO : def.o[k](value);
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
export const $site = (def, options, dir, id) => {
  const o = {};
  const rejected = [];
  for (const k of Object.keys(options))
    if (own(def.o, k)) {
      const decoded = def.o[k](options[k][1]);
      if (decoded === NO) rejected.push(k);
      else o[k] = decoded;
    }
  const d = dirOf(dir && dir[1]);
  const i = id && id[1];
  const memos = Object.create(null);
  return (c, operand, source) => {
    const arg = argOf(operand);
    const x = def.a(arg === undefined ? undefined : arg.v);
    return x === NO ? { fb: source } : annotate(def.r(c, x, o, rejected, arg, memoOf(memos, c.l)), source, d, i);
  };
};

/** A placeholder: its string, isolated by the default bidi strategy, or else its parts, queued. */
export const $ph = (c, v, source) => {
  let ok = false;
  let value;
  let formatted;
  if (v.fb === undefined) {
    if (c.s && v.g) ok = (value = v.f(true)) !== undefined;
    else if (v.f !== undefined && (formatted = v.f()) !== undefined) {
      ok = true;
      value = formatted.value;
    }
  }
  const d = ok ? v.d : "auto";
  const i = ok && v.i;
  const fb = v.fb === undefined ? source : v.fb;
  if (c.s) return isolated(c, d, i, ok ? value : "{" + fb + "}");
  const part = ok
    ? { type: formatted.type, value, parts: formatted.parts || [], locale: c.l }
    : { type: "fallback", source: fb };
  if (ok && v.i && v.d !== "auto") part.dir = v.d;
  if (ok && v.id !== undefined) part.id = v.id;
  return $q(c, isolatedParts(c, d, i, part));
};

/** Whether a placeholder goes without isolates: none asked for, or LTR in LTR text. */
const bare = (c, d, i) => !c.b || (d === "ltr" && c.d === "ltr" && !i);
const isolated = (c, d, i, s) => (bare(c, d, i) ? s : isolates[d] + s + POP.value);
const isolatedParts = (c, d, i, part) =>
  bare(c, d, i) ? [part] : [{ type: "bidiIsolation", value: isolates[d] }, part, POP];

/** A markup placeholder. */
export const $mk = (kind, name, options, id) => {
  const resolved = {};
  for (const k of Object.keys(options)) {
    const option = options[k];
    if (option[0] || option[1].fb === undefined) resolved[k] = optionValue(option);
  }
  const part = { type: "markup", kind, name, options: resolved };
  const i = id === undefined ? undefined : optionValue(id);
  if (typeof i === "string") part.id = i;
  return [part];
};

/** Selects on a value: the first matching case whose plan matches, then the '*' case. */
export const $sw = (v, keys, cases, otherwise) => {
  const matched = v.fb === undefined && v.s !== undefined ? v.s(keys) : undefined;
  if (matched !== undefined)
    for (const key of matched) {
      const found = cases[keys.indexOf(key)]();
      if (found !== undefined) return found;
    }
  return otherwise === undefined ? undefined : otherwise();
};

/** The first plan that matches. */
export const $ch = (plans) => {
  for (const plan of plans) {
    const found = plan();
    if (found !== undefined) return found;
  }
  return undefined;
};

/** Formats with one locale's implementation: its string when 's', else its parts. */
const run = (impl, l, d, s, params, options) => {
  const c = { l, d, b: options === undefined || options.bidiIsolation !== "none", s, q: [] };
  // Nothing matched: an empty pattern.
  const out = impl(c, params === undefined ? {} : params) || "";
  return s ? out : unqueue(c, out);
};

/** The locale whose implementation serves 'l': itself, else the first along its chain that has one, else the base locale. */
const resolve = (impls, l) => {
  if (own(impls, l)) return l;
  if (own(chains, l)) for (const f of chains[l]) if (own(impls, f)) return f;
  return baseLocale;
};

/** A message over its locales: called for its string, or through '.parts' for its parts. */
const messageOf = (locales, impl) => {
  const at = (s, params, options) => {
    const requested = options === undefined || options.locale === undefined ? getLocale() : options.locale;
    const l = isLocale(requested) ? requested : baseLocale;
    return run(impl(resolve(locales, l)), l, own(dirs, l) ? dirs[l] : "ltr", s, params, options);
  };
  const format = (params, options) => at(true, params, options);
  format.parts = (params, options) => at(false, params, options);
  return format;
};

/** A message with every locale's implementation inlined. */
export const $message = (impls) => messageOf(impls, (l) => impls[l]);

const numberLiteral = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][-+]?\d+)?$/;
const numeric = (v) => {
  const n = typeof v === "number" ? v : typeof v === "string" && numberLiteral.test(v) ? Number(v) : NaN;
  return Number.isFinite(n) ? n : NO;
};
const oneOf = (...values) => (v) => (values.includes(v) ? v : NO);
const digits = (v) =>
  typeof v === "number"
    ? Number.isInteger(v) && v >= 0 && v <= 99
      ? v
      : NO
    : typeof v === "string" && /^(?:0|[1-9]\d?)$/.test(v)
      ? Number(v)
      : NO;
const bool = (v) => (typeof v === "boolean" ? v : v === "true" ? true : v === "false" ? false : NO);
const str = (v) => (typeof v === "string" ? v : NO);
const matching = (pattern) => (v) => (typeof v === "string" && pattern.test(v) ? v : NO);
const increments = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000];
const increment = (v) => {
  const n = typeof v === "string" && /^\d+$/.test(v) ? Number(v) : v;
  return increments.includes(n) ? n : NO;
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
  roundingMode: oneOf("ceil", "floor", "expand", "trunc", "halfCeil", "halfFloor", "halfExpand", "halfTrunc", "halfEven"),
};
const select = oneOf("plural", "ordinal", "exact");

const intlOptions = (o) => {
  const r = omit(o, ["useGrouping"]);
  if (o.useGrouping !== undefined) r.useGrouping = o.useGrouping === "never" ? false : o.useGrouping;
  return r;
};

const keywords = ["zero", "one", "two", "few", "many", "other"];
const digitOptions = ["minimumIntegerDigits", "minimumFractionDigits", "minimumSignificantDigits", "maximumSignificantDigits"];
const exactOptions = digitOptions.concat(["maximumFractionDigits", "roundingPriority", "roundingIncrement", "roundingMode", "trailingZeroDisplay"]);

const selectNumber = (c, fmt, mode, value, keys, m) => {
  let exact;
  if (Number.isInteger(value) && digitOptions.every((k) => fmt[k] === undefined))
    exact = String(Number.isSafeInteger(value) ? value : BigInt(value));
  else {
    const format = memo(m, "e", () => numberFormat("en", { ...pick(fmt, exactOptions), useGrouping: false }));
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
const nv = (c, t, v, o, fmt, mode, selected, hide, m) => {
  // With 's', the string alone, which 'g' says it gives.
  const formatted = (s) => {
    const format = memo(m, "n", () => numberFormat(c.l, fmt));
    if (format === undefined) return undefined;
    if (s && hide === undefined) return format.format(v).trim();
    const parts = format.formatToParts(v).filter((part) => hide === undefined || !hide(part));
    const value = parts.map((part) => part.value).join("").trim();
    return s ? value : { type: "number", value, parts };
  };
  return {
    t,
    v,
    o,
    d: c.d,
    f: formatted,
    g: true,
    s: mode === undefined ? undefined : (keys) => selectNumber(c, fmt, mode, selected === undefined ? v : selected, keys, m),
  };
};

const modeOf = (o, rejected) => (rejected.includes("select") ? undefined : o.select || "plural");

export const $number = {
  a: numeric,
  o: /* @__PURE__ */ merge({ select }, numberOptions),
  l: ["select"],
  r: (c, x, o, rejected, arg, m) =>
    nv(c, "number", x, o, intlOptions(omit(o, ["select"])), modeOf(o, rejected), undefined, undefined, m),
};

export const $integer = {
  a: numeric,
  o: /* @__PURE__ */ merge({ select }, /* @__PURE__ */ pick(numberOptions, ["signDisplay", "useGrouping", "minimumIntegerDigits", "maximumSignificantDigits"])),
  l: ["select"],
  r: (c, x, o, rejected, arg, m) =>
    nv(c, "integer", Math.trunc(x), o, { ...intlOptions(omit(o, ["select"])), maximumFractionDigits: 0 }, modeOf(o, rejected), undefined, undefined, m),
};

const decodeAll = (decoders, values) => {
  const r = {};
  for (const k of Object.keys(decoders)) {
    const decoded = decoders[k](values[k]);
    if (decoded !== NO) r[k] = decoded;
  }
  return r;
};

export const $offset = {
  a: numeric,
  o: { add: digits, subtract: digits },
  r: (c, x, o, rejected, arg, m) => {
    if ((o.add === undefined) === (o.subtract === undefined)) return undefined;
    const delta = o.add === undefined ? -o.subtract : o.add;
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

const percentFormat = (o) => {
  const fmt = { ...intlOptions(o), style: "percent" };
  if (o.minimumSignificantDigits !== undefined || o.maximumSignificantDigits !== undefined) return fmt;
  const minimum = o.minimumFractionDigits ?? 0;
  return { ...fmt, minimumFractionDigits: minimum, maximumFractionDigits: o.maximumFractionDigits ?? minimum };
};

export const $percent = {
  a: numeric,
  o: /* @__PURE__ */ omit(numberOptions, ["minimumIntegerDigits", "roundingIncrement"]),
  r: (c, x, o, rejected, arg, m) =>
    nv(c, "percent", x, o, percentFormat(o), "plural", Number((x * 100).toPrecision(15)), undefined, m),
};

const currencyCode = matching(/^[A-Za-z]{3}$/);
const isSeparator = (part) => part.type === "literal" && /^[\s  ]*$/.test(part.value);

const measured = (key, decode) => (v) => {
  const n = numeric(v);
  if (n !== NO) return n;
  if (typeof v !== "object" || v === null) return NO;
  const value = numeric(v.value);
  const by = decode(v[key]);
  return value === NO || by === NO ? NO : { value, [key]: by };
};

export const $currency = {
  a: measured("currency", currencyCode),
  o: /* @__PURE__ */ merge(
    {
      currency: currencyCode,
      currencySign: oneOf("accounting", "standard"),
      currencyDisplay: oneOf("narrowSymbol", "symbol", "name", "code", "never"),
      fractionDigits: (v) => (v === "auto" ? v : digits(v)),
    },
    /* @__PURE__ */ pick(numberOptions, ["useGrouping", "minimumIntegerDigits", "minimumSignificantDigits", "maximumSignificantDigits", "trailingZeroDisplay", "roundingPriority", "roundingIncrement", "roundingMode"]),
  ),
  r: (c, x, o, rejected, arg, m) => {
    const isNumber = typeof x === "number";
    if (isNumber === (o.currency === undefined)) return undefined;
    const code = (isNumber ? o.currency : x.currency).toUpperCase();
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

export const $unit = {
  a: measured("unit", unitIdentifier),
  o: /* @__PURE__ */ merge(
    { unit: unitIdentifier, usage: str, unitDisplay: oneOf("short", "narrow", "long") },
    /* @__PURE__ */ omit(numberOptions, ["trailingZeroDisplay"]),
  ),
  r: (c, x, o, rejected, arg, m) => {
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

export const $string = {
  a: (v) =>
    v === undefined || typeof v === "string" || typeof v === "boolean" || typeof v === "bigint" || (typeof v === "number" && Number.isFinite(v))
      ? v
      : NO,
  o: {},
  r: (c, x) => {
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
const dateOf = (v, input) => {
  const normalized = typeof v === "string" && !v.includes("T") ? v + "T00:00:00" : v;
  return new Date(input && typeof v === "string" && !dateTimeOffset.test(v) ? normalized + "Z" : normalized);
};
const instant = (v) => {
  if (!(v instanceof Date) && !(typeof v === "number" && Number.isFinite(v)) && !(typeof v === "string" && dateTimeLiteral.test(v)))
    return NO;
  const date = dateOf(v, false);
  const floating = typeof v === "string" && !dateTimeOffset.test(v);
  const inputDate = floating ? dateOf(v, true) : date;
  return Number.isNaN(date.getTime()) || Number.isNaN(inputDate.getTime()) ? NO : { value: v, date, inputDate, floating };
};
const inputTimeZone = (v) => {
  if (typeof v !== "string") return "UTC";
  const zone = dateTimeOffset.exec(v)?.[1];
  return zone === undefined || zone === "Z" ? "UTC" : zone;
};
const fields = oneOf("weekday", "day-weekday", "month-day", "month-day-weekday", "year-month-day", "year-month-day-weekday");
const length = oneOf("long", "medium", "short");
const precision = oneOf("hour", "minute", "second");
const timeZoneStyle = oneOf("long", "short");
const calendar = matching(/^[a-z0-9]{3,8}(?:-[a-z0-9]{3,8})*$/);

const dateFormat = (set, size) => {
  const names = set.split("-");
  const has = (name) => names.includes(name);
  return {
    year: has("year") ? "numeric" : undefined,
    month: has("month") ? (size === "short" ? "numeric" : size === "medium" ? "short" : "long") : undefined,
    day: has("day") ? "numeric" : undefined,
    weekday: has("weekday") ? (size === "long" ? "long" : "short") : undefined,
  };
};
const timeFormat = (size) => ({
  hour: "numeric",
  minute: size === "hour" ? undefined : "2-digit",
  second: size === "second" ? "2-digit" : undefined,
});

const clock = { calendar: "gregory", numberingSystem: "latn", hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" };
/** How far a zone's clock is ahead of UTC at a time, in milliseconds. */
const offsetAt = (zone, time) => {
  const at = {};
  for (const part of dateTimeFormat("en", merge(clock, { timeZone: zone })).formatToParts(time)) at[part.type] = Number(part.value);
  const wall = new Date(0);
  wall.setUTCFullYear(at.year, at.month - 1, at.day);
  wall.setUTCHours(at.hour, at.minute, at.second);
  return wall.getTime() - Math.floor(time / 1000) * 1000;
};
/**
 * When a zone's clock shows the time 'utc' shows in UTC: the first time if it
 * shows it twice, and as if the clock hadn't yet gone forward if it skips it.
 */
const inZone = (utc, zone) => {
  const before = utc - offsetAt(zone, utc - 864e5);
  const after = utc - offsetAt(zone, utc + 864e5);
  return new Date(before + offsetAt(zone, before) !== utc && after + offsetAt(zone, after) === utc ? after : before);
};

const dateTime = (c, resolved, o, fmt, m) => {
  const input = o.timeZone === "input";
  const local = getTimeZone();
  const zone = input ? inputTimeZone(resolved.value) : o.timeZone === undefined ? local : o.timeZone;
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
  const time = floating && dateTimeFormat("en", { timeZone: local }) !== undefined ? inZone(resolved.inputDate.getTime(), local) : date;
  // No string path: V8's format() writes U+202F as a space, and formatToParts() doesn't.
  return {
    t: "datetime",
    v: resolved.value,
    o,
    d: c.d,
    f: () => {
      const parts = format.formatToParts(time);
      return { type: "datetime", value: parts.map((part) => part.value).join(""), parts };
    },
  };
};

export const $datetime = {
  a: instant,
  o: { dateFields: fields, dateLength: length, timePrecision: precision, timeZoneStyle, hour12: bool, timeZone: str, calendar },
  l: ["dateFields", "dateLength", "timePrecision", "timeZoneStyle"],
  i: ["timeZone", "calendar", "hour12"],
  r: (c, x, o, rejected, arg, m) =>
    dateTime(
      c,
      x,
      o,
      { ...dateFormat(o.dateFields || "year-month-day", o.dateLength || "medium"), ...timeFormat(o.timePrecision || "minute") },
      m,
    ),
};

export const $date = {
  a: instant,
  o: { fields, length, timeZone: str, calendar },
  l: ["fields", "length"],
  i: ["timeZone", "calendar"],
  r: (c, x, o, rejected, arg, m) => dateTime(c, x, o, dateFormat(o.fields || "year-month-day", o.length || "medium"), m),
};

export const $time = {
  a: instant,
  o: { precision, timeZoneStyle, hour12: bool, timeZone: str, calendar },
  l: ["precision", "timeZoneStyle"],
  i: ["timeZone", "calendar", "hour12"],
  r: (c, x, o, rejected, arg, m) => dateTime(c, x, o, timeFormat(o.precision || "minute"), m),
};

const style = oneOf("long", "short", "narrow");
const formatted = (t, parts) => ({ type: t, value: parts.map((part) => part.value).join(""), parts });

export const $l10n_list = {
  a: (v) => (Array.isArray(v) && v.every((s) => typeof s === "string") ? v : NO),
  o: { type: oneOf("conjunction", "disjunction", "unit"), style },
  r: (c, x, o) => ({
    t: "l10n:list",
    v: x,
    o,
    d: "auto",
    f: () => {
      const format = listFormat(c.l, o);
      return format === undefined ? undefined : formatted("l10n:list", format.formatToParts(x));
    },
  }),
};

export const $l10n_relativeTime = {
  a: numeric,
  o: {
    unit: oneOf("year", "quarter", "month", "week", "day", "hour", "minute", "second"),
    numeric: oneOf("always", "auto"),
    style,
  },
  r: (c, x, o) =>
    o.unit === undefined
      ? undefined
      : {
          t: "l10n:relativeTime",
          v: x,
          o,
          d: c.d,
          f: () => {
            const format = relativeTimeFormat(c.l, omit(o, ["unit"]));
            return format === undefined ? undefined : formatted("l10n:relativeTime", format.formatToParts(x, o.unit));
          },
        },
};
`;

/** The functions `internal.js` implements, by MessageFormat name. */
export const functions: ReadonlyArray<string> = [
  "string",
  "number",
  "integer",
  "offset",
  "percent",
  "currency",
  "unit",
  "datetime",
  "date",
  "time",
  "l10n:list",
  "l10n:relativeTime",
];

/** The name `internal.js` exports a function it implements under: `$number`, `$l10n_list`. */
export const builtinIdentifier = (name: string): string => `$${name.replace(":", "_")}`;

/**
 * Adapts a project's function definition to the shape of the defaults: a
 * decoder that throws rejects its value, and a handler or method that
 * throws makes the expression fall back.
 */
const adapter = String.raw`const attempt = (f) => (v) => {
  try {
    return f(v);
  } catch {
    return NO;
  }
};
const guard = (f) =>
  typeof f === "function"
    ? (...args) => {
        try {
          return f(...args);
        } catch {
          return undefined;
        }
      }
    : undefined;
const define = (def) => {
  const o = {};
  const options = def.options || {};
  for (const k of Object.keys(options)) o[k] = attempt(options[k]);
  return {
    a: attempt(def.operand || ((v) => v)),
    o,
    l: def.literal,
    i: def.inherit,
    r: (c, x, options, rejected, arg) => {
      let v;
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
      return { t: v.type, v: v.value, o: v.options || {}, d: v.dir || "auto", f: guard(v.format), s: guard(v.select) };
    },
  };
};
`;

/**
 * The name a project's own function is exported under from `internal.js`:
 * `$fn_` and its MessageFormat name, every character but an ASCII letter or
 * digit written as `_<hex code point>_`.
 */
export const customIdentifier = (name: string): string =>
  `$fn_${Arr.join(
    Arr.map(Array.from(name), (ch) =>
      /^[A-Za-z0-9]$/.test(ch) ? ch : `_${(ch.codePointAt(0) ?? 0).toString(16)}_`,
    ),
    "",
  )}`;

/**
 * The split layout's message: each locale's implementation is a module that
 * `loadLocale` imports, and formatting in a locale not yet loaded throws.
 */
const split = String.raw`
/** A message whose locales are modules of their own, loaded by 'loadLocale'. */
export const $split = (loaders) => {
  const impls = {};
  const pending = {};
  registerLoader((requested) => {
    const locale = resolve(loaders, requested);
    if (own(impls, locale)) return undefined;
    if (!own(pending, locale))
      pending[locale] = loaders[locale]().then(
        (module) => {
          impls[locale] = module.default;
        },
        (error) => {
          delete pending[locale];
          throw error;
        },
      );
    return pending[locale];
  });
  return messageOf(loaders, (l) => {
    if (!own(impls, l)) throw new Error("effect-l10n: locale " + JSON.stringify(l) + " is not loaded; await loadLocale(" + JSON.stringify(l) + ") first");
    return impls[l];
  });
};
`;

/**
 * The per-locale layout's message: one locale's implementation, for a build
 * that ships only that locale. Asking it for another locale throws.
 */
const fixed = String.raw`
/** A message in one locale, with its direction resolved when it was emitted. */
export const $fixed = (l, d, impl) => {
  const at = (s, params, options) => {
    if (options !== undefined && options.locale !== undefined && options.locale !== l)
      throw new Error("effect-l10n: this build has only the locale " + JSON.stringify(l) + ", not " + JSON.stringify(options.locale));
    return run(impl, l, d, s, params, options);
  };
  const format = (params, options) => at(true, params, options);
  format.parts = (params, options) => at(false, params, options);
  return format;
};
`;

/** How `run` decides on isolates by default, and with the target's `bidiIsolation: "none"`; the default costs nothing. */
const isolatedByDefault = 'b: options === undefined || options.bidiIsolation !== "none"';
const isolatedOnRequest = 'b: options !== undefined && options.bidiIsolation === "default"';

/** The helpers only a layout's message modules call. */
const layoutHelpers: R.ReadonlyRecord<Layout, string> = { inline: "", split, perLocale: fixed };

/**
 * `internal.js`, given the directions that aren't `ltr`, the fallback chains,
 * the project's own functions' sources, the layout and whether placeholders
 * are isolated when a call doesn't say.
 */
export const formatModule = (
  directions: string,
  chains: Chains,
  custom: R.ReadonlyRecord<string, string>,
  layout: Layout,
  bidiIsolation: BidiIsolation,
): string => {
  const own = R.toEntries(custom);
  const defined = Arr.isReadonlyArrayEmpty(own)
    ? ""
    : `
${adapter}
${Arr.join(
  Arr.map(
    own,
    ([name, source]) =>
      `export const ${customIdentifier(name)} = /* @__PURE__ */ define(${source.trim()});\n`,
  ),
  "\n",
)}`;
  return `// Generated by effect-l10n. Do not edit.
import { baseLocale, getLocale, getTimeZone, isLocale${layout === "split" ? ", registerLoader" : ""} } from "./runtime.js";

const dirs = ${directions};
const chains = ${Schema.encodeSync(Json)(chains)};

${bidiIsolation === "none" ? Str.replace(isolatedByDefault, isolatedOnRequest)(helpers) : helpers}${layoutHelpers[layout]}${defined}`;
};

/** The helpers' declarations. */
const declarations = (layout: Layout): string => `// Generated by effect-l10n. Do not edit.
import type { Message, Part } from "./runtime.js";

export interface Context {
  readonly l: string;
  readonly d: string;
  readonly b: boolean;
  readonly s: boolean;
  readonly q: Array<Parts>;
}
export type Value = object;
export type Def = object;
export type Option = readonly [0, Value] | readonly [1, string];
export type Options = Readonly<Record<string, Option>>;
export type Parts = Array<Part<string>>;
export type Site = (c: Context, operand: Value | undefined, source: string) => Value;
export type Impl = (c: Context, p: Readonly<Record<string, unknown>>) => string | undefined;

export declare const $lit: (value: string) => Value;
export declare const $param: (c: Context, p: Readonly<Record<string, unknown>>, name: string) => Value;
export declare const $s: (c: Context, p: Readonly<Record<string, unknown>>, name: string) => string;
export declare const $q: (c: Context, parts: Parts) => string;
export declare const $t: (c: Context, value: string) => string;
export declare const $bind: (v: Value, source: string) => Value;
export declare const $call: (c: Context, def: Def | undefined, operand: Value | undefined, options: Options, source: string, dir?: Option, id?: Option) => Value;
export declare const $site: (def: Def, options: Options, dir?: Option, id?: Option) => Site;
export declare const $ph: (c: Context, v: Value, source: string) => string;
export declare const $mk: (kind: "open" | "close" | "standalone", name: string, options: Options, id?: Option) => Parts;
export declare const $sw: (v: Value, keys: ReadonlyArray<string>, cases: ReadonlyArray<() => string | undefined>, otherwise?: () => string | undefined) => string | undefined;
export declare const $ch: (plans: ReadonlyArray<() => string | undefined>) => string | undefined;
export declare const $message: <P, M extends string>(impls: Readonly<Record<string, Impl>>) => Message<P, M>;${
  layout === "split"
    ? "\nexport declare const $split: <P, M extends string>(loaders: Readonly<Record<string, () => Promise<{ readonly default: Impl }>>>) => Message<P, M>;"
    : layout === "perLocale"
      ? "\nexport declare const $fixed: <P, M extends string>(locale: string, dir: string, impl: Impl) => Message<P, M>;"
      : ""
}
export declare const $string: Def;
export declare const $number: Def;
export declare const $integer: Def;
export declare const $offset: Def;
export declare const $percent: Def;
export declare const $currency: Def;
export declare const $unit: Def;
export declare const $datetime: Def;
export declare const $date: Def;
export declare const $time: Def;
export declare const $l10n_list: Def;
export declare const $l10n_relativeTime: Def;
`;

/** `internal.d.ts`: loose types for the helpers, which `.ts` output type-checks against. */
export const formatDeclarations = (
  custom: R.ReadonlyRecord<string, string>,
  layout: Layout,
): string =>
  `${declarations(layout)}${Arr.join(
    Arr.map(R.keys(custom), (name) => `export declare const ${customIdentifier(name)}: Def;\n`),
    "",
  )}`;
