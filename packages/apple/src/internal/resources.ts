// Turns a message's trees into resource strings: Foundation format strings
// whose placeholders the accessor fills with values it has already
// formatted (`%1$@`), with the bidi isolates the reference would add baked
// in, and plural variations selected by a trailing integer argument.
import type * as Lowering from "@thomasfosterau/effect-l10n/compiler/Lowering";
import * as DataModel from "@thomasfosterau/effect-l10n/messageformat/DataModel";
import { directionOf } from "@thomasfosterau/effect-l10n/messageformat/Formatter";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import * as Schema from "effect/Schema";
import { numberOptionsOf } from "./swift";
import { type Selector, segmentOf, type Tree, treeOf, type World } from "./tree";
import {
  paramPlacement,
  placement,
  resolve,
  resolveSelector,
  selectsOnFractionDigits,
  type SwiftType,
  type Value,
} from "./values";

/** How markup becomes text: dropped, or Markdown for `AttributedString(markdown:)`. */
export type MarkupMode = "strip" | "markdown";

/** Settings that change resource strings. */
export interface TextOptions {
  readonly bidiIsolation: "default" | "none";
  readonly markup: MarkupMode;
}

/** A value the accessor formats and passes as a string. */
export interface Arg {
  readonly expression: DataModel.Expression;
  readonly value: Value;
}

/** One resource string: its key, the strings it reads, and its format. */
export interface Resource {
  readonly key: string;
  readonly args: ReadonlyArray<Arg>;
  readonly body:
    | { readonly _tag: "Text"; readonly format: string }
    | {
        readonly _tag: "Plural";
        readonly selector: Selector;
        /** The substitution's name: the selector's, as an identifier. */
        readonly variable: string;
        /** The 1-based position of the integer the plural rule reads, after `args`. */
        readonly countArg: number;
        readonly categories: ReadonlyArray<{ readonly category: string; readonly format: string }>;
      };
}

/** The accessor's decisions in one locale, down to resources. */
export type Dispatch =
  | { readonly _tag: "Unit"; readonly resource: Resource }
  | {
      readonly _tag: "Branch";
      readonly selector: Selector;
      readonly branches: ReadonlyArray<{ readonly world: World; readonly tree: Dispatch }>;
    };

const isolates = { ltr: "⁦", rtl: "⁧", auto: "⁨" } as const;
const pop = "⁩";

const escapeFormat = (text: string): string => text.replaceAll("%", "%%");

const escapeMarkdown = (text: string): string => text.replaceAll(/[\\`*_[\]~]/g, "\\$&");

const markdown: R.ReadonlyRecord<string, readonly [string, string]> = {
  b: ["**", "**"],
  strong: ["**", "**"],
  i: ["*", "*"],
  em: ["*", "*"],
  s: ["~~", "~~"],
  del: ["~~", "~~"],
  code: ["`", "`"],
};

const canonical = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const isLink = (part: DataModel.Markup) => part.name === "a" || part.name === "link";

/** Markup as Markdown; a link's close reads the `href` of the open before it. */
const markupText = (
  part: DataModel.Markup,
  before: ReadonlyArray<DataModel.Pattern[number]>,
  mode: MarkupMode,
): string => {
  if (mode === "strip" || part.kind === "standalone") return "";
  if (isLink(part)) {
    if (part.kind === "open") return "[";
    const open = Arr.findLast(
      before,
      (p): p is DataModel.Markup =>
        !P.isString(p) && p.type === "markup" && p.kind === "open" && p.name === part.name,
    );
    const href = Option.flatMap(open, (o) => Option.fromUndefinedOr(o.options["href"]));
    return Option.match(href, {
      onNone: () => "]()",
      onSome: (h) => (h.type === "literal" ? `](${h.value.replaceAll(")", "%29")})` : "]()"),
    });
  }
  return Option.match(R.get(markdown, part.name), {
    onNone: () => "",
    onSome: ([open, close]) => (part.kind === "open" ? open : close),
  });
};

/** An identifier for a substitution, from a variable name. */
const variableName = (name: string): string => {
  const safe = name.replaceAll(/[^A-Za-z0-9_]/g, "_");
  return /^[0-9]/.test(safe) ? `_${safe}` : safe;
};

interface Context {
  readonly locale: string;
  readonly declarations: ReadonlyArray<DataModel.Declaration>;
  readonly types: R.ReadonlyRecord<string, SwiftType>;
  readonly options: TextOptions;
}

/** The format string of a pattern, adding each value it reads to `args`. */
const formatOf = (context: Context, pattern: DataModel.Pattern, args: Array<Arg>): string => {
  const message = directionOf(context.locale);
  const isolate = (dir: "ltr" | "rtl" | "auto", forced: boolean, content: string) =>
    context.options.bidiIsolation === "none" || (dir === "ltr" && message === "ltr" && !forced)
      ? content
      : `${isolates[dir]}${content}${pop}`;
  return Arr.join(
    Arr.map(pattern, (part, at): string => {
      if (P.isString(part)) {
        const text = escapeFormat(part);
        return context.options.markup === "markdown" ? escapeMarkdown(text) : text;
      }
      if (part.type === "markup") {
        return markupText(part, pattern.slice(0, at), context.options.markup);
      }
      const value = resolve(context.declarations, R.keys(context.types), part);
      if (P.isTagged(value, "Literal")) return isolate("auto", false, escapeFormat(value.text));
      if (P.isTagged(value, "Fallback"))
        return isolate("auto", false, escapeFormat(`{${value.source}}`));
      // Values that resolve alike format alike, so they share an argument.
      const key = canonical(value);
      const found = Arr.findFirstIndex(args, (a) => canonical(a.value) === key);
      const index = Option.getOrElse(found, () => {
        args.push({ expression: part, value });
        return args.length - 1;
      });
      const where = P.isTagged(value, "Param")
        ? paramPlacement(context.types[value.name] ?? "String", context.locale)
        : placement(value, context.locale);
      return isolate(where.dir, where.isolate, `%${index + 1}$@`);
    }),
    "",
  );
};

const resourceOf = (
  context: Context,
  key: string,
  tree: Extract<Tree, { _tag: "Unit" }>,
): Resource => {
  const args: Array<Arg> = [];
  const body = tree.body;
  if (P.isTagged(body, "Text")) {
    const format = formatOf(context, body.pattern, args);
    return { key, args, body: { _tag: "Text", format } };
  }
  const categories = Arr.map(body.categories, (c) => ({
    category: c.category,
    format: formatOf(context, c.pattern, args),
  }));
  return {
    key,
    args,
    body: {
      _tag: "Plural",
      selector: body.selector,
      variable: variableName(body.selector.name),
      countArg: args.length + 1,
      categories,
    },
  };
};

/** A resource key: the message ID, then the accessor's decisions on the way. */
const keyOf = (id: string, path: ReadonlyArray<string>): string =>
  Arr.isReadonlyArrayEmpty(path) ? id : `${id}#${Arr.join(path, "/")}`;

const dispatchOf = (
  context: Context,
  id: string,
  tree: Tree,
  path: ReadonlyArray<string>,
): Dispatch =>
  P.isTagged(tree, "Unit")
    ? { _tag: "Unit", resource: resourceOf(context, keyOf(id, path), tree) }
    : {
        _tag: "Branch",
        selector: tree.selector,
        branches: Arr.map(tree.branches, ({ world, tree: sub }) => ({
          world,
          tree: dispatchOf(context, id, sub, [...path, segmentOf(tree.selector, world)]),
        })),
      };

/** Every resource a dispatch reaches. */
export const resourcesOf = (dispatch: Dispatch): ReadonlyArray<Resource> =>
  P.isTagged(dispatch, "Unit")
    ? [dispatch.resource]
    : Arr.flatMap(dispatch.branches, (b) => resourcesOf(b.tree));

/** Swift parameter types by parameter name. */
export type Types = R.ReadonlyRecord<string, SwiftType>;

/** A lowered message's dispatch in one locale. */
export const dispatchFor = (
  message: Lowering.Message,
  lowered: Lowering.Lowered,
  types: Types,
  options: TextOptions,
): Dispatch =>
  dispatchOf(
    { locale: lowered.locale, declarations: lowered.declarations, types, options },
    message.id,
    treeOf(lowered, (name) => {
      const value = resolveSelector(lowered.declarations, R.keys(types), name);
      return {
        selects: P.isTagged(value, "Call") && value.selects,
        digits: selectsOnFractionDigits(value),
        options: numberOptionsOf(value),
      };
    }),
    [],
  );
