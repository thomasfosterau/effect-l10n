/**
 * What is wrong with a message's text: what the compiler reports about one
 * message on its own, plus calls to functions that don't exist.
 */
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import type * as DataModel from "@thomasfosterau/effect-l10n/messageformat/DataModel";
import type { MessageFunction } from "@thomasfosterau/effect-l10n/messageformat/MessageFunction";
import {
  Reason,
  UnknownFunction,
} from "@thomasfosterau/effect-l10n/messageformat/MessageFormatError";
import * as Parser from "@thomasfosterau/effect-l10n/messageformat/Parser";
import * as Validation from "@thomasfosterau/effect-l10n/messageformat/Validation";

/** The functions messages may call, by name. */
export type Functions = Record.ReadonlyRecord<string, MessageFunction>;

export interface Finding {
  readonly severity: "error" | "warning";
  readonly code: Reason["code"];
  readonly message: string;
  /** Offsets in the message's text. */
  readonly start: number;
  readonly end: number;
}

const finding =
  (length: number) =>
  ({ severity, reason }: Pick<Validation.Diagnostic, "severity" | "reason">): Finding => ({
    severity,
    code: reason.code,
    // The place it names is an offset in the text, which the editor marks.
    message: Reason.guards.InvalidSyntax(reason) ? `Expected ${reason.expected}` : reason.message,
    start: reason.span?.start ?? 0,
    end: reason.span?.end ?? length,
  });

type Placeholder = DataModel.Expression | DataModel.Markup;

const patternsOf = (message: DataModel.Message): ReadonlyArray<DataModel.Pattern> =>
  message.type === "message"
    ? [message.pattern]
    : Array.map(message.variants, ({ value }) => value);

const placeholdersOf = (message: DataModel.Message): ReadonlyArray<Placeholder> => [
  ...Array.map(message.declarations, ({ value }) => value),
  ...Array.filter(
    Array.flatten(patternsOf(message)),
    (part): part is Placeholder => !Predicate.isString(part),
  ),
];

const unknownFunctions = (
  message: DataModel.Message,
  functions: Functions,
  custom: ReadonlyArray<string>,
) =>
  Array.filterMap(placeholdersOf(message), (part) => {
    const called = part.type === "expression" ? part.function : undefined;
    if (
      called === undefined ||
      Record.has(functions, called.name) ||
      Array.contains(custom, called.name)
    ) {
      return Result.failVoid;
    }
    const span = called.span ?? part.span;
    const reason =
      span === undefined
        ? new UnknownFunction({ function: called.name })
        : new UnknownFunction({ function: called.name, span });
    return Result.succeed({ severity: "warning", reason } as const);
  });

interface Options {
  readonly locale: string;
  readonly functions: Functions;
  /** The names of the project's own functions. */
  readonly custom: ReadonlyArray<string>;
}

/** Everything found in a message's text; one syntax error hides the rest. */
export const findings = (text: string, options: Options): ReadonlyArray<Finding> =>
  Array.map(
    Result.match(Parser.parseResult(text), {
      onFailure: ({ reason }) => [{ severity: "error", reason } as const],
      onSuccess: (message) => [
        ...Validation.check(message, { locale: options.locale }),
        ...unknownFunctions(message, options.functions, options.custom),
      ],
    }),
    finding(text.length),
  );

/** The message a text is, if it has no errors. */
export const valid = (text: string): Option.Option<DataModel.Message> =>
  Result.getSuccess(Result.flatMap(Parser.parseResult(text), Validation.validateResult));
