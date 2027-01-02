/**
 * The Compose Multiplatform target: `composeResources` string tables and
 * typed Kotlin accessors in common code, for Android, iOS, desktop and web.
 * No formatter is the same on all of them, so each locale's number and date
 * formats are read from `Intl` when the code is generated, and the accessors
 * write the same text as the reference formatter everywhere.
 *
 * @since 0.3.0
 */
import type * as Config from "@thomasfosterau/effect-l10n/Config";
import * as Lowering from "@thomasfosterau/effect-l10n/compiler/Lowering";
import {
  check as checkNative,
  dispatchesOf,
  type Dispatch,
  type Limits,
  literalOr,
  resourcesOf,
  type Types,
  typesOf,
  Value,
} from "@thomasfosterau/effect-l10n/compiler/internal/native";
import {
  type FileTree,
  make,
  type Target,
  TargetError,
  type Unsupported,
} from "@thomasfosterau/effect-l10n/compiler/Target";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { accessorNames, clashOf } from "./internal/accessors";
import { composeAccessorFiles } from "./internal/composeAccessors";
import { composeRoundingModes } from "./internal/composeKotlin";
import { composeResourceFiles, composeResourceOptions } from "./internal/composeResources";
import { datePattern, Format, formatOf, hasVariableCurrency } from "./internal/formats";
import { repeated, resourceName } from "./internal/names";
import { compile, resourceClash } from "./internal/resources";
import { Shared, withDefault } from "./internal/options";

/**
 * The generated Kotlin.
 *
 * - `package`: the package it is in.
 * - `resources`: the package of the generated `Res` class, which Gradle's
 *   `compose.resources { packageOfResClass = … }` sets.
 * - `name`: the accessors' object, `L10n` by default; the code they share is
 *   in `<name>Support`, `<name>Messages` and `<name>Formats`.
 * - `access`: the accessors' visibility.
 *
 * @category options
 * @since 0.3.0
 */
export const ComposeKotlinOptions = Schema.Struct({
  package: Shared.PackageName.annotateKey({ description: "The package the accessors are in" }),
  resources: Shared.PackageName.annotateKey({
    description: "The package of the generated `Res` class, as `packageOfResClass` sets it",
  }),
  name: withDefault(Shared.Identifier, "L10n").annotateKey({
    description: "The accessors' object; the code they share has names that start with it",
  }),
  access: Shared.Access,
});

/**
 * @category options
 * @since 0.3.0
 */
export type ComposeKotlinOptions = typeof ComposeKotlinOptions.Type;

/**
 * The Compose Multiplatform target's options.
 *
 * - `kotlin`: the accessors' settings, or `false` for none.
 * - `file`: the resource files' name, `strings` by default.
 * - `prefix`: what every resource name starts with.
 * - `bidiIsolation`: `default` isolates placeholders as the reference does.
 *
 * @category options
 * @since 0.3.0
 */
export const ComposeOptions = Schema.Struct({
  kotlin: Schema.Union([Schema.Literal(false), ComposeKotlinOptions]).annotateKey({
    description: "The accessors' settings; `false` emits only resources",
  }),
  file: Shared.ResourceFile,
  prefix: Shared.ResourcePrefix.annotateKey({
    description: "What every resource name starts with",
  }),
  bidiIsolation: Shared.BidiIsolation,
});

/**
 * @category options
 * @since 0.3.0
 */
export type ComposeOptions = typeof ComposeOptions.Type;

/** Two messages that become the same accessor, or the same function behind it. */
const accessorClash = (
  name: string,
  messages: ReadonlyArray<Lowering.Message>,
): Option.Option<string> =>
  Option.orElse(clashOf(name, messages), () =>
    Option.map(
      repeated(messages, ({ id }) => resourceName(id)),
      ([before, each]) =>
        `messages ${before.id} and ${each.id} both become ${name}Messages.${resourceName(each.id)}`,
    ),
  );

/** Every emitted file of a lowered project. */
const files = Effect.fn("ComposeTarget.emit")(function* (
  project: Lowering.Project,
  options: ComposeOptions,
): Effect.fn.Return<FileTree, TargetError> {
  const { kotlin, bidiIsolation, file, prefix } = options;
  const compiled = Array.map(project.messages, (message) =>
    compile(message, composeResourceOptions(bidiIsolation, kotlin !== false), prefix),
  );
  const marker =
    kotlin === false
      ? Option.none()
      : Option.some(resourceName(`${prefix}${kotlin.name.toLowerCase()}_localization`));
  const clash = Option.orElse(resourceClash(compiled, Option.toArray(marker)), () =>
    kotlin === false ? Option.none() : accessorClash(kotlin.name, project.messages),
  );
  if (Option.isSome(clash)) {
    return yield* new TargetError({ target: "compose", details: clash.value });
  }
  const resources = composeResourceFiles(project, compiled, { file, marker });
  if (kotlin === false || Option.isNone(marker)) return resources;

  return {
    ...resources,
    ...composeAccessorFiles(project, compiled, kotlin, { marker: marker.value, bidiIsolation }),
  };
});

const simpleUnits: ReadonlyArray<string> = /* @__PURE__ */ Intl.supportedValuesOf("unit");

/** What the accessors can do, of what `Intl` does. */
const limits: Limits = {
  roundingModes: Record.keys(composeRoundingModes),
  units: /* @__PURE__ */ Array.flatMap(simpleUnits, (unit) => [
    unit,
    ...Array.map(simpleUnits, (per) => `${unit}-per-${per}`),
  ]),
  calendars: ["buddhist", "gregory"],
  decidesResources: true,
};

/** What a value needs that isn't known, or isn't Gregorian, when the code is generated. */
const problemsOf = (types: Types, value: Value, locale: string): ReadonlyArray<string> => {
  if (!Value.$is("Call")(value)) return [];
  if (hasVariableCurrency(value)) return [`:${value.fn} option currency set by a variable`];
  const calendar = literalOr(value.options, "calendar", "gregory");
  const isWritten = Option.match(formatOf(types, value), {
    onNone: () => true,
    onSome: (format) => Format.$is("Number")(format) || Option.isSome(datePattern(locale, format)),
  });
  // The shared check reports a calendar the message names.
  if (isWritten || !Array.contains(limits.calendars, calendar)) return [];
  return Record.has(value.options, "timeZoneStyle")
    ? [`:${value.fn} option timeZoneStyle`]
    : [`:${value.fn} in this language's own calendar, without calendar=gregory`];
};

const problemsIn = (
  message: Lowering.Message,
  dispatches: Record.ReadonlyRecord<string, Dispatch>,
): ReadonlyArray<Unsupported> => {
  const types = typesOf(message);
  return Array.flatMap(Record.toEntries(dispatches), ([locale, dispatch]) => {
    const lowered = message.locales[locale];
    const formatLocale = lowered === undefined ? locale : Lowering.formatLocale(lowered);
    const features = Array.flatMap(resourcesOf(dispatch), ({ args }) =>
      Array.flatMap(args, ({ value }) => problemsOf(types, value, formatLocale)),
    );
    return Array.map(Array.dedupe(features), (feature) => ({ locale, feature }));
  });
};

/**
 * The Compose Multiplatform target itself.
 *
 * @category targets
 * @since 0.3.0
 */
export const composeTarget: Target<typeof ComposeOptions> = {
  name: "compose",
  options: ComposeOptions,
  capabilities: {
    selectors: "any",
    hasExactKeys: true,
    functions: "all",
    markup: "strip",
    hasAccessors: true,
  },
  emit: (project, options) => files(project, options),
  check: (message, options) => {
    const dispatches = dispatchesOf(
      message,
      composeResourceOptions(options.bidiIsolation, options.kotlin !== false),
    );
    return [...checkNative(message, dispatches, limits), ...problemsIn(message, dispatches)];
  },
  accessors: (id, options) => {
    const name = resourceName(`${options.prefix}${id}`);
    return [
      `string.${name}`,
      `plurals.${name}`,
      ...(options.kotlin === false ? [] : accessorNames(id)),
    ];
  },
};

/**
 * Lists the Compose Multiplatform target in a config:
 * `targets: [compose({ kotlin: { package: "com.example.l10n", resources: "com.example.resources" } })]`.
 *
 * @category constructors
 * @since 0.3.0
 */
export const compose: (
  options: typeof ComposeOptions.Encoded,
) => Config.Target<typeof ComposeOptions> = make(composeTarget);
