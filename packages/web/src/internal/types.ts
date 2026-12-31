// Declarations for the emitted message modules: exact parameter types from
// the functions each parameter is read through, and JSDoc from the
// message's metadata.
import type * as Ir from "@thomasfosterau/effect-l10n/compiler/Ir";
import type * as Lowering from "@thomasfosterau/effect-l10n/compiler/Lowering";
import * as Plan from "@thomasfosterau/effect-l10n/compiler/Plan";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as String from "effect/String";
import { quote } from "./codegen";

const primitive = "string | number | boolean | bigint";
const numeric = "number";
const dateTime = "Date | number | string";

const typeOfFunction: Record.ReadonlyRecord<string, string> = {
  string: primitive,
  number: numeric,
  integer: numeric,
  offset: numeric,
  percent: numeric,
  currency: "number | { readonly value: number; readonly currency: string }",
  unit: "number | { readonly value: number; readonly unit: string }",
  datetime: dateTime,
  date: dateTime,
  time: dateTime,
  "l10n:list": "ReadonlyArray<string>",
  "l10n:relativeTime": numeric,
};

/** A parameter's type: what every function it is read through accepts. */
const paramType = (param: Ir.Param): string =>
  Array.match(
    Array.dedupe(
      Array.map(param.functions, (fn) =>
        Option.getOrElse(Record.get(typeOfFunction, fn), () => "unknown"),
      ),
    ),
    {
      onEmpty: () => primitive,
      onNonEmpty: (types) =>
        types.length === 1
          ? Array.headNonEmpty(types)
          : Array.join(
              Array.map(types, (type) => `(${type})`),
              " & ",
            ),
    },
  );

const isIdentifier = (name: string) => /^[A-Za-z_$][\w$]*$/.test(name);

/** The parameters' object type. */
const paramsType = (params: ReadonlyArray<Ir.Param>): string =>
  Array.isReadonlyArrayEmpty(params)
    ? "Readonly<Record<string, never>> | void"
    : `{ ${Array.join(
        Array.map(
          params,
          (param) =>
            `readonly ${isIdentifier(param.name) ? param.name : quote(param.name)}: ${paramType(param)}`,
        ),
        "; ",
      )} }`;

/** The markup names a message's patterns use in any locale, as a union. */
const markupType = (message: Lowering.Message): string =>
  Array.match(
    Array.sort(
      Array.dedupe(
        Array.flatMap(Record.values(message.locales), (value) =>
          Array.flatMap(Plan.leaves(value.plan), (pattern) =>
            Array.filterMap(pattern, (part) =>
              !Predicate.isString(part) && part.type === "markup"
                ? Result.succeed(part.name)
                : Result.failVoid,
            ),
          ),
        ),
      ),
      String.Order,
    ),
    { onEmpty: () => "never", onNonEmpty: (names) => Array.join(Array.map(names, quote), " | ") },
  );

const escapeComment = (text: string) => text.replaceAll("*/", "*\\/");

/** A JSDoc block from a message's description and context. */
export const docComment = (message: Lowering.Message): string => {
  const lines = [
    ...Option.toArray(Option.fromUndefinedOr(message.description)),
    ...Option.toArray(
      Option.map(Option.fromUndefinedOr(message.context), (character) => `Context: ${character}`),
    ),
    `Message \`${message.id}\`.`,
  ];
  return `/**\n${Array.join(
    Array.map(
      Array.flatMap(lines, (line) => String.split(escapeComment(line), "\n")),
      (line) => ` * ${line}`.trimEnd(),
    ),
    "\n *\n",
  )}\n */\n`;
};

/** The type of a message's export. */
export const messageType = (message: Lowering.Message, params: ReadonlyArray<Ir.Param>): string =>
  `Message<${paramsType(params)}, ${markupType(message)}>`;
