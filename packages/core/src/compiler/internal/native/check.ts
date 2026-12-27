// What a platform's formatters and an accessor's plural rules can't do as the
// reference does, for a target's `check` to report.
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import * as Result from "effect/Result";
import type * as Lowering from "../../Lowering";
import * as Plan from "../../Plan";
import type { Unsupported } from "../../Target";
import { Dispatch, ResourceBody } from "./dispatch";
import { literalOf, literalOr, pluralResolved, resolvedFor } from "./numbers";
import { resourcesOf, typesOf } from "./resources";
import { type Selector, World } from "./tree";
import { formats, isNumeric, isTemporal, OptionValue, resolveSelector, Value } from "./values";

/** What a platform can do, of what its formatters may lack. */
export interface Limits {
  /** The `Intl` rounding modes it has. */
  readonly roundingModes: ReadonlyArray<string>;
  /** The CLDR units it has. */
  readonly units: ReadonlyArray<string>;
  /** The CLDR calendars it has. */
  readonly calendars: ReadonlyArray<string>;
  /** Whether the accessor's rules choose a plural resource's category too. */
  readonly decidesResources: boolean;
}

/** What a selector's plural rules can't read as the reference does. */
const pluralProblems = (
  selector: Selector,
  value: Value,
  limits: Limits,
): ReadonlyArray<string> => {
  const variables =
    Value.$is("Call")(value) &&
    Arr.some(R.values(value.options), (option) => OptionValue.$is("Variable")(option));
  return Option.match(pluralResolved(selector), {
    onNone: () => [`plural selection on $${selector.name} with these options`],
    onSome: (resolved) => [
      ...(variables
        ? [`plural selection on $${selector.name} with an option set by a variable`]
        : []),
      ...(resolved.roundingPriority === "auto" && resolved.trailingZeroDisplay === "auto"
        ? []
        : [`plural selection on $${selector.name} with roundingPriority or trailingZeroDisplay`]),
      ...(Arr.contains(limits.roundingModes, resolved.roundingMode ?? "halfExpand")
        ? []
        : [`plural selection on $${selector.name} with roundingMode ${resolved.roundingMode}`]),
    ],
  });
};

/** What a value uses that the platform's formatters can't do as the reference does. */
const problemsOf = (value: Value, limits: Limits): ReadonlyArray<string> => {
  if (!Value.$is("Call")(value)) return [];
  const nested = Option.match(value.operand, {
    onNone: () => [],
    onSome: (o) => problemsOf(o, limits),
  });
  const variables = Arr.flatMap(R.toEntries(value.options), ([name, option]) =>
    OptionValue.$is("Variable")(option) && !Arr.contains(["currency", "timeZone"], name)
      ? [`:${value.fn} option ${name} set by a variable`]
      : [],
  );
  const own: Array<string> = [];
  if (isNumeric(value.fn)) {
    Option.match(resolvedFor(value), {
      onNone: () => {
        own.push(`:${value.fn} with these options`);
      },
      onSome: (resolved) => {
        if (resolved.roundingPriority !== "auto") own.push(`:${value.fn} option roundingPriority`);
        if (resolved.trailingZeroDisplay !== "auto")
          own.push(`:${value.fn} option trailingZeroDisplay`);
        if (!Arr.contains(limits.roundingModes, resolved.roundingMode ?? "halfExpand")) {
          own.push(`:${value.fn} roundingMode ${resolved.roundingMode}`);
        }
        if (resolved.useGrouping === "always" || resolved.useGrouping === "min2") {
          own.push(`:${value.fn} useGrouping ${resolved.useGrouping}`);
        }
      },
    });
    if (value.fn === "unit" && !Arr.contains(limits.units, literalOr(value.options, "unit", ""))) {
      own.push(`:unit unit ${literalOr(value.options, "unit", "(none)")}`);
    }
  }
  if (
    value.fn !== "l10n:list" &&
    Option.exists(value.operand, (o) => Value.$is("Call")(o) && o.fn === "l10n:list")
  ) {
    own.push(`:${value.fn} of a list`);
  }
  if (isTemporal(value.fn)) {
    Option.map(
      Option.filter(
        literalOf(value.options, "calendar"),
        (c) => !Arr.contains(limits.calendars, c),
      ),
      (calendar) => own.push(`:${value.fn} calendar ${calendar}`),
    );
  }
  return [...nested, ...variables, ...own];
};

/** The selectors whose plural categories or digits the accessor decides. */
const decidedIn = (dispatch: Dispatch, resources: boolean): ReadonlyArray<Selector> =>
  Dispatch.$is("Branch")(dispatch)
    ? [
        ...((dispatch.selector.how === "cardinal" || dispatch.selector.how === "ordinal") &&
        (dispatch.selector.digits ||
          Arr.some(dispatch.branches, (b) => World.$is("Category")(b.world)))
          ? [dispatch.selector]
          : []),
        ...Arr.flatMap(dispatch.branches, (b) => decidedIn(b.tree, resources)),
      ]
    : resources && ResourceBody.$is("Plural")(dispatch.resource.body)
      ? [dispatch.resource.body.selector]
      : [];

/** Plural selection the accessor's CLDR rules can't do as the reference does. */
const selectionProblems = (
  message: Lowering.Message,
  lowered: Lowering.Lowered,
  dispatch: Dispatch,
  limits: Limits,
): ReadonlyArray<string> => {
  const selectors: ReadonlyArray<Selector> = Arr.dedupeWith(
    decidedIn(dispatch, limits.decidesResources),
    (a, b) => a.name === b.name,
  );
  return Arr.flatMap(selectors, (selector: Selector) =>
    pluralProblems(
      selector,
      resolveSelector(lowered.declarations, R.keys(typesOf(message)), selector.name),
      limits,
    ),
  );
};

/** The functions a message calls that the accessors don't format, such as a project's own. */
const unformatted = (lowered: Lowering.Lowered): ReadonlyArray<string> =>
  Arr.filterMap(
    [...Arr.map(lowered.declarations, (d) => d.value), ...Arr.flatten(Plan.leaves(lowered.plan))],
    (part) =>
      P.isString(part) ||
      part.type !== "expression" ||
      part.function === undefined ||
      formats(part.function.name)
        ? Result.failVoid
        : Result.succeed(`:${part.function.name}`),
  );

/** What a platform's resources and formatters can't do in a message, by locale. */
export const check = (
  message: Lowering.Message,
  dispatches: R.ReadonlyRecord<string, Dispatch>,
  limits: Limits,
): ReadonlyArray<Unsupported> =>
  Arr.flatMap(R.toEntries(dispatches), ([locale, dispatch]) =>
    Arr.map(
      Arr.dedupe([
        ...Option.match(R.get(message.locales, locale), {
          onNone: () => [],
          onSome: (lowered) => [
            ...unformatted(lowered),
            ...selectionProblems(message, lowered, dispatch, limits),
          ],
        }),
        ...Arr.flatMap(resourcesOf(dispatch), (r) =>
          Arr.flatMap(r.args, (a) => problemsOf(a.value, limits)),
        ),
      ]),
      (feature) => ({ locale, feature }),
    ),
  );
