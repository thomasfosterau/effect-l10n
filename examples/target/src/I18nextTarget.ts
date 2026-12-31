/**
 * A target that writes i18next v4 JSON: `<locale>/<namespace>.json`, with a
 * plural message as a key per category (`items_one`, `items_other`).
 */
import type * as Lowering from "@thomasfosterau/effect-l10n/compiler/Lowering";
import type * as Plan from "@thomasfosterau/effect-l10n/compiler/Plan";
import * as Target from "@thomasfosterau/effect-l10n/compiler/Target";
import type * as DataModel from "@thomasfosterau/effect-l10n/messageformat/DataModel";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";

export const Options = Schema.Struct({
  /** The i18next namespace, which names each locale's file. */
  namespace: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("translation"))),
});

/** The end of an interpolation that formats as a MessageFormat function does. */
const formats: Record.ReadonlyRecord<string, string> = {
  string: "",
  number: ", number",
  integer: ", number(maximumFractionDigits: 0)",
};

/** A piece of a message in i18next's syntax, or why it has none. */
type Converted = { readonly text: string } | { readonly unsupported: string };

const converted = (text: string): Converted => ({ text });
const unsupported = (feature: string): Converted => ({ unsupported: feature });

/** The function an expression formats with: its own, or its variable's `.input` one. */
const functionOf = (
  { declarations }: Lowering.Lowered,
  expression: DataModel.VariableExpression,
): Option.Option<DataModel.FunctionRef> =>
  Option.orElse(Option.fromUndefinedOr(expression.function), () =>
    Option.flatMap(
      Array.findFirst(declarations, (d) => d.type === "input" && d.name === expression.arg.name),
      (d) => Option.fromUndefinedOr(d.value.function),
    ),
  );

const isLocal = ({ declarations }: Lowering.Lowered, name: string): boolean =>
  Array.some(declarations, (d) => d.type === "local" && d.name === name);

const convertPart = (lowered: Lowering.Lowered, part: DataModel.Pattern[number]): Converted => {
  if (Predicate.isString(part)) {
    return /\{\{|\{$|\$t\(/.test(part)
      ? unsupported("text that i18next reads as a placeholder")
      : converted(part);
  }
  // The compiler has already stripped markup, as the capabilities ask.
  if (part.type === "markup") return converted("");
  if (!("arg" in part) || part.arg.type !== "variable") return unsupported("a literal placeholder");
  const { name } = part.arg;
  if (!/^\w+$/.test(name)) return unsupported(`a parameter named $${name}`);
  if (isLocal(lowered, name)) {
    return unsupported(`.local $${name}`);
  }
  return Option.match(functionOf(lowered, part as DataModel.VariableExpression), {
    onNone: () => converted(`{{${name}}}`),
    onSome: (fn) =>
      Record.isEmptyReadonlyRecord(fn.options)
        ? converted(`{{${name}${formats[fn.name] ?? ""}}}`)
        : unsupported(`options of :${fn.name}`),
  });
};

/** A message's text for one key, `items_one` say. */
interface Entry {
  readonly key: string;
  readonly parts: ReadonlyArray<Converted>;
}

/**
 * What a plan always formats, if it decides nothing. A category's plan is a
 * chain: its own pattern, if it has one, then the `*` one. The first matches.
 */
const patternOf = (plan: Plan.Plan): Option.Option<DataModel.Pattern> =>
  Match.valueTags(plan, {
    Leaf: ({ pattern }) => Option.some(pattern),
    Chain: ({ plans }) => patternOf(plans[0]),
    Switch: () => Option.none(),
  });

/**
 * A lowered message as i18next's keys. The compiler has already reported
 * anything but a pattern, or one plural selector with a pattern per category.
 */
const entriesOf = (id: string, lowered: Lowering.Lowered): ReadonlyArray<Entry> => {
  const entry = (key: string, plan: Plan.Plan): Entry => ({
    key,
    parts: Option.match(patternOf(plan), {
      onNone: () => [unsupported("this selection")],
      onSome: Array.map((part) => convertPart(lowered, part)),
    }),
  });
  const { plan } = lowered;
  if (plan._tag !== "Switch") return [entry(id, plan)];
  const { selector, kind, cases } = plan;
  return kind === "plural" && selector === "count" && !isLocal(lowered, selector)
    ? Array.map(cases, (c) => entry(`${id}_${c.key}`, c.plan))
    : [{ key: id, parts: [unsupported(`${kind} selection on $${selector}`)] }];
};

/** One locale's file, or the key that two messages both need. */
const fileOf = (
  project: Lowering.Project,
  locale: string,
): Effect.Effect<string, Target.TargetError> => {
  const entries = Array.flatMap(project.messages, (message) =>
    Option.match(Record.get(message.locales, locale), {
      onNone: () => [],
      onSome: (lowered) => entriesOf(message.id, lowered),
    }),
  );
  const keys = Array.map(entries, ({ key }) => key);
  return Option.match(
    Array.findFirst(keys, (key, i) => keys.indexOf(key) !== i),
    {
      onSome: (key) =>
        Effect.fail(
          new Target.TargetError({
            target: "i18next",
            details: `two messages need the key ${key}`,
          }),
        ),
      onNone: () => {
        const texts = Record.fromEntries(
          Array.map(entries, ({ key, parts }) => [
            key,
            Array.join(
              Array.map(parts, (part) => ("text" in part ? part.text : "")),
              "",
            ),
          ]),
        );
        return Effect.succeed(`${JSON.stringify(texts, null, 2)}\n`);
      },
    },
  );
};

export const target: Target.Target<typeof Options> = {
  name: "i18next",
  options: Options,
  // One plural selector, no exact numbers, three functions, plain text, and
  // no generated code: the compiler reports whatever needs more than this.
  capabilities: {
    selectors: "plural",
    maxSelectors: 1,
    hasExactKeys: false,
    functions: Record.keys(formats),
    markup: "strip",
    hasAccessors: false,
  },
  // What the capabilities can't say.
  check: (message) =>
    Array.flatMap(Record.toEntries(message.locales), ([locale, lowered]) =>
      Array.map(
        Array.dedupe(
          Array.flatMap(entriesOf(message.id, lowered), ({ parts }) =>
            Array.flatMap(parts, (part) => ("unsupported" in part ? [part.unsupported] : [])),
          ),
        ),
        (feature) => ({ locale, feature }),
      ),
    ),
  emit: (project, options) =>
    Effect.map(
      Effect.forEach(
        project.locales,
        (locale) =>
          Effect.map(
            fileOf(project, locale),
            (text) => [`${locale}/${options.namespace}.json`, text] as const,
          ),
        { concurrency: 1 },
      ),
      Record.fromEntries,
    ),
  // An app calls a message by its ID: `t("cart.items", { count })`.
  accessors: (id) => [id],
};

/** Lists the target in a config: `targets: [i18next({ namespace: "app" })]`. */
export const i18next = Target.make(target);
