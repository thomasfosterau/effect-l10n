// Turns a message's trees into resource strings, whose placeholders the
// accessor fills with values it has already formatted, with the bidi
// isolates the reference would add baked in.
import * as Lowering from "../../Lowering";
import type * as DataModel from "../../../messageformat/DataModel";
import { directionOf } from "../../../messageformat/Formatter";
import * as Array from "effect/Array";
import type * as Data from "effect/Data";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import {
  type Arg,
  Dispatch,
  type Format,
  type Resource,
  ResourceBody,
  type Segment,
} from "./dispatch";
import { numberOptionsOf } from "./numbers";
import { Body, segmentOf, type Selector, Tree, treeOf } from "./tree";
import {
  paramPlacement,
  type ParamType,
  paramType,
  placement,
  resolve,
  resolveSelector,
  selectsOnFractionDigits,
  Value,
} from "./values";

/** How a target writes messages into its resources. */
export interface ResourceOptions {
  readonly bidiIsolation: "default" | "none";
  /** A pattern's own text, escaped for the markup its strings hold, if any. */
  readonly text: (text: string) => string;
  /** The text of a literal or a fallback, which is known when the resource is written. */
  readonly value: (text: string) => string;
  /** Markup as text, given the parts before it. */
  readonly markup: (part: DataModel.Markup, before: DataModel.Pattern) => string;
  /** Whether a plural resource can hold a cardinal selector of a message's text. */
  readonly holds: (selector: Selector, message: Lowering.Message) => boolean;
}

const isolates = { ltr: "\u2066", rtl: "\u2067", auto: "\u2068" } as const;
const pop = "\u2069";

const canonical = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/** A value without how it selects, which its text and its number don't show. */
const withoutSelection = (value: Value): Value =>
  Value.$is("Call")(value)
    ? Value.Call({
        ...value,
        operand: Option.map(value.operand, withoutSelection),
        options: Record.remove(value.options, "select"),
        selects: true,
      })
    : value;

/** A value as text, equal for values that format alike. */
export const keyOfValue = (value: Value): string => canonical(withoutSelection(value));

/** An open tag's option of a markup's close, or of itself. */
export const markupOption = (
  part: DataModel.Markup,
  before: DataModel.Pattern,
  name: string,
): Option.Option<DataModel.Markup["options"][string]> => {
  const open =
    part.kind === "open"
      ? Option.some(part)
      : Array.findLast(
          before,
          (value): value is DataModel.Markup =>
            !Predicate.isString(value) &&
            value.type === "markup" &&
            value.kind === "open" &&
            value.name === part.name,
        );
  return Option.flatMap(open, (markup) => Option.fromUndefinedOr(markup.options[name]));
};

/** Segments with neighbouring text joined. */
const joined = (segments: ReadonlyArray<Segment>): Format =>
  Array.reduce(segments, Array.empty<Segment>(), (all, segment) => {
    const last = all.at(-1);
    if (segment === "") return all;
    return Predicate.isString(segment) && Predicate.isString(last)
      ? [...Array.dropRight(all, 1), `${last}${segment}`]
      : [...all, segment];
  });

interface Context {
  readonly locale: string;
  readonly declarations: ReadonlyArray<DataModel.Declaration>;
  readonly types: Record.ReadonlyRecord<string, ParamType>;
  readonly options: ResourceOptions;
}

/** The format of a pattern, adding each value it reads to `args`. */
const formatOf = (context: Context, pattern: DataModel.Pattern, args: Array<Arg>): Format => {
  const message = directionOf(context.locale);
  const isolate = (dir: "ltr" | "rtl" | "auto", forced: boolean, content: Segment) =>
    context.options.bidiIsolation === "none" || (dir === "ltr" && message === "ltr" && !forced)
      ? [content]
      : [isolates[dir], content, pop];
  return joined(
    Array.flatMap(pattern, (part, at): ReadonlyArray<Segment> => {
      if (Predicate.isString(part)) return [context.options.text(part)];
      if (part.type === "markup") return [context.options.markup(part, pattern.slice(0, at))];
      const value = resolve(context.declarations, Record.keys(context.types), part);
      if (Value.$is("Literal")(value))
        return isolate("auto", false, context.options.value(value.text));
      if (Value.$is("Fallback")(value))
        return isolate("auto", false, context.options.value(`{${value.source}}`));
      // Values that resolve alike format alike, so they share an argument.
      const key = keyOfValue(value);
      const found = Array.findFirstIndex(args, (arg) => keyOfValue(arg.value) === key);
      const index = Option.getOrElse(found, () => {
        args.push({ declarations: context.declarations, expression: part, value });
        return args.length - 1;
      });
      const where = Value.$is("Param")(value)
        ? paramPlacement(context.types[value.name] ?? "text", context.locale)
        : placement(value, context.locale);
      return isolate(where.dir, where.isolate, { arg: index + 1 });
    }),
  );
};

const resourceOf = (
  context: Context,
  key: string,
  tree: Data.TaggedEnum.Value<Tree, "Unit">,
): Resource => {
  const args: Array<Arg> = [];
  const body = tree.body;
  if (Body.$is("Text")(body)) {
    const format = formatOf(context, body.pattern, args);
    return { key, args, body: ResourceBody.Text({ format }) };
  }
  const categories = Array.map(body.categories, (category) => ({
    category: category.category,
    format: formatOf(context, category.pattern, args),
  }));
  return {
    key,
    args,
    body: ResourceBody.Plural({
      selector: body.selector,
      countArg: args.length + 1,
      categories,
    }),
  };
};

/** A resource key: the message ID, then the accessor's decisions on the way. */
const keyOf = (id: string, path: ReadonlyArray<string>): string =>
  Array.isReadonlyArrayEmpty(path) ? id : `${id}#${Array.join(path, "/")}`;

const dispatchOf = (
  context: Context,
  id: string,
  tree: Tree,
  path: ReadonlyArray<string>,
): Dispatch =>
  Tree.$is("Unit")(tree)
    ? Dispatch.Unit({ resource: resourceOf(context, keyOf(id, path), tree) })
    : Dispatch.Branch({
        selector: tree.selector,
        branches: Array.map(tree.branches, ({ world, tree: sub }) => ({
          world,
          tree: dispatchOf(context, id, sub, [...path, segmentOf(tree.selector, world)]),
        })),
      });

/** Every resource a dispatch reaches. */
export const resourcesOf = (dispatch: Dispatch): ReadonlyArray<Resource> =>
  Dispatch.$is("Unit")(dispatch)
    ? [dispatch.resource]
    : Array.flatMap(dispatch.branches, (branch) => resourcesOf(branch.tree));

/** Parameter types by NFC parameter name. */
export type Types = Record.ReadonlyRecord<string, ParamType>;

/** A message's parameter types. */
export const typesOf = (message: Lowering.Message): Types =>
  Record.fromEntries(
    Array.map(message.params, (param) => [param.name.normalize("NFC"), paramType(param)] as const),
  );

/** Whether a text fell back to another language or script in any locale. */
export const crossesLanguages = (message: Lowering.Message): boolean =>
  Array.some(Record.values(message.locales), (each) => Lowering.formatLocale(each) !== each.locale);

/** Every locale a project's texts format in: its own, and any a text fell back to. */
export const formatLocalesOf = (project: Lowering.Project): ReadonlyArray<string> =>
  Array.dedupe<ReadonlyArray<string>>([
    ...project.locales,
    ...Array.flatMap(project.messages, (message) =>
      Array.map(Record.values(message.locales), (lowered) => Lowering.formatLocale(lowered)),
    ),
  ]);

/** A message's dispatch in every locale. */
export const dispatchesOf = (
  message: Lowering.Message,
  options: ResourceOptions,
): Record.ReadonlyRecord<string, Dispatch> =>
  Record.map(message.locales, (lowered) => dispatchFor(message, lowered, options));

/** A lowered message's dispatch in one locale, with the plurals and direction its text formats in. */
export const dispatchFor = (
  message: Lowering.Message,
  lowered: Lowering.Lowered,
  options: ResourceOptions,
): Dispatch => {
  const types = typesOf(message);
  const locale = Lowering.formatLocale(lowered);
  return dispatchOf(
    { locale, declarations: lowered.declarations, types, options },
    message.id,
    treeOf(
      lowered,
      (name) => {
        const value = resolveSelector(lowered.declarations, Record.keys(types), name);
        return {
          selects: Value.$is("Call")(value) && value.selects,
          digits: selectsOnFractionDigits(value),
          options: numberOptionsOf(value),
        };
      },
      (selector) => options.holds(selector, message),
      locale,
    ),
    [],
  );
};
