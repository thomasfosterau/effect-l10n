import * as Array from "effect/Array";
import * as Predicate from "effect/Predicate";
import type * as DataModel from "../DataModel";

/** A message's patterns: its own, or each variant's. */
const patternsOf = (message: DataModel.Message): ReadonlyArray<DataModel.Pattern> =>
  message.type === "message"
    ? [message.pattern]
    : Array.map(message.variants, (variant) => variant.value);

/** Every expression and markup in a message's patterns, in order. */
export const placeholders = (
  message: DataModel.Message,
): ReadonlyArray<DataModel.Expression | DataModel.Markup> =>
  Array.flatMap(patternsOf(message), (pattern) =>
    Array.filter(
      pattern,
      (part): part is DataModel.Expression | DataModel.Markup => !Predicate.isString(part),
    ),
  );
