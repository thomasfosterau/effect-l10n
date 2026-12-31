/**
 * The Android target: string resources (`strings.xml` with `<plurals>`) and
 * typed Kotlin accessors for Views and Compose. A `<plurals>` holds one
 * plural selector; the accessors decide every other one, format each value
 * with Android's ICU as the reference formatter would with `Intl`, and pass
 * the results to the resource.
 *
 * @since 0.3.0
 */
import type * as Config from "@thomasfosterau/effect-l10n/Config";
import * as Plan from "@thomasfosterau/effect-l10n/compiler/Plan";
import type * as Lowering from "@thomasfosterau/effect-l10n/compiler/Lowering";
import {
  check as checkNative,
  dispatchesOf,
  type Limits,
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
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { accessorFiles, accessorNames, clashOf } from "./internal/accessors";
import { calendars, roundingModes, units } from "./internal/kotlin";
import { resourceName } from "./internal/names";
import { type Compiled, compile, type Markers, resourceFiles } from "./internal/resources";
import { resourceOptions } from "./internal/strings";

const withDefault = <S extends Schema.Top>(schema: S, value: S["Encoded"]) =>
  schema.pipe(Schema.withDecodingDefaultKey(Effect.succeed(value)));

const PackageName = Schema.String.check(
  Schema.isPattern(/^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/, { identifier: "PackageName" }),
);

const Identifier = Schema.String.check(
  Schema.isPattern(/^[A-Za-z]\w*$/, { identifier: "KotlinIdentifier" }),
);

/**
 * The generated Kotlin.
 *
 * - `package`: the package it is in.
 * - `namespace`: the module's `namespace`, where `R` is; `package` by default.
 * - `name`: the accessors' object, `L10n` by default; the support code is
 *   `<name>Support`.
 * - `access`: the accessors' visibility.
 * - `compose`: also emit `@Composable` variants, which read the resources
 *   from the composition. They need Compose UI 1.9 or later.
 *
 * @category options
 * @since 0.3.0
 */
export const KotlinOptions = Schema.Struct({
  package: PackageName.annotateKey({ description: "The package the accessors are in" }),
  namespace: Schema.optionalKey(PackageName).annotateKey({
    description: "The Gradle module's `namespace`, where its `R` is; `package` without it",
  }),
  name: withDefault(Identifier, "L10n").annotateKey({
    description: "The accessors' object; the support code is `<name>Support`",
  }),
  access: withDefault(Schema.Literals(["public", "internal"]), "public").annotateKey({
    description: "The accessors' visibility",
  }),
  compose: withDefault(Schema.Boolean, false).annotateKey({
    description: "Also emit `@Composable` variants, which need Compose UI 1.9 or later",
  }),
});

/**
 * @category options
 * @since 0.3.0
 */
export type KotlinOptions = typeof KotlinOptions.Type;

/**
 * The Android target's options.
 *
 * - `kotlin`: the accessors' settings, or `false` for none.
 * - `file`: the resource files' name, `strings` by default.
 * - `prefix`: what every resource name starts with, for a module with a
 *   `resourcePrefix`.
 * - `markup`: `strip` it, or turn it into `html` for `Html.fromHtml`.
 * - `bidiIsolation`: `default` isolates placeholders as the reference does.
 *
 * @category options
 * @since 0.3.0
 */
export const Options = Schema.Struct({
  kotlin: Schema.Union([Schema.Literal(false), KotlinOptions]).annotateKey({
    description: "The accessors' settings; `false` emits only resources",
  }),
  file: withDefault(
    Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]*$/, { identifier: "ResourceFile" })),
    "strings",
  ).annotateKey({
    description: "The resource files' name, for a module that has a `strings.xml` of its own",
  }),
  prefix: withDefault(
    Schema.String.check(Schema.isPattern(/^(?:[A-Za-z_]\w*)?$/, { identifier: "ResourcePrefix" })),
    "",
  ).annotateKey({
    description: "What every resource name starts with, for a module with a `resourcePrefix`",
  }),
  markup: withDefault(Schema.Literals(["strip", "html"]), "strip").annotateKey({
    description: "`strip` drops markup; `html` writes it as HTML for `Html.fromHtml`",
  }),
  bidiIsolation: withDefault(Schema.Literals(["default", "none"]), "default").annotateKey({
    description:
      "`default` wraps placeholders in Unicode isolates as the reference formatter does; `none` doesn't",
  }),
});

/**
 * @category options
 * @since 0.3.0
 */
export type Options = typeof Options.Type;

/** The resources that tell the accessors about a table. */
const markersOf = ({ kotlin, prefix }: Options): Option.Option<Markers> => {
  if (kotlin === false) return Option.none();
  const name = (of: string) => resourceName(`${prefix}${kotlin.name.toLowerCase()}_${of}`);
  return Option.some({ localization: name("localization"), categories: name("categories") });
};

/** Two messages that need the same resource name, or one that needs an accessors' one. */
const resourceClash = (
  compiled: ReadonlyArray<Compiled>,
  markers: Option.Option<Markers>,
): Option.Option<string> => {
  const all = [
    ...Array.map(Array.flatMap(Option.toArray(markers), Record.values), (name) => ({
      name,
      by: "the accessors",
    })),
    ...Array.flatMap(compiled, ({ message, names }) =>
      Array.map(Record.values(names), (name) => ({ name, by: `message ${message.id}` })),
    ),
  ];
  return Array.findFirst(all, (each, index) =>
    Option.map(
      Array.findFirst(Array.take(all, index), (before) => before.name === each.name),
      (before) => `${before.by} and ${each.by} both need the resource name ${each.name}`,
    ),
  );
};

/** Every emitted file of a lowered project. */
const files = Effect.fn("AndroidTarget.emit")(function* (
  project: Lowering.Project,
  options: Options,
): Effect.fn.Return<FileTree, TargetError> {
  const compiled = Array.map(project.messages, (message) =>
    compile(message, resourceOptions(options, options.kotlin !== false), options.prefix),
  );
  const markers = markersOf(options);
  const clash = Option.orElse(resourceClash(compiled, markers), () =>
    options.kotlin === false ? Option.none() : clashOf(options.kotlin.name, project.messages),
  );
  if (Option.isSome(clash)) {
    return yield* new TargetError({ target: "android", details: clash.value });
  }

  const { kotlin } = options;
  const resources = resourceFiles(project, compiled, { file: options.file, markers });
  return Option.match(markers, {
    onNone: () => resources,
    onSome: (names) =>
      kotlin === false
        ? resources
        : {
            ...resources,
            ...accessorFiles(project, compiled, kotlin, {
              markers: names,
              html: options.markup === "html",
              bidiIsolation: options.bidiIsolation,
            }),
          },
  });
});

/** What Android's ICU has, of what `Intl` does. */
const limits: Limits = {
  roundingModes: Record.keys(roundingModes),
  units,
  calendars,
  decidesResources: true,
};

/** Markup options set by a variable, whose value HTML in a resource can't hold. */
const markupProblems = (message: Lowering.Message): ReadonlyArray<Unsupported> =>
  Array.flatMap(Record.toEntries(message.locales), ([locale, lowered]) =>
    Array.map(
      Array.dedupe(
        Array.flatMap(Array.flatten(Plan.leaves(lowered.plan)), (part) =>
          Predicate.isString(part) || part.type !== "markup"
            ? []
            : Array.flatMap(Record.toEntries(part.options), ([name, option]) =>
                option.type === "variable"
                  ? [`markup #${part.name} option ${name} set by a variable`]
                  : [],
              ),
        ),
      ),
      (feature) => ({ locale, feature }),
    ),
  );

/**
 * The Android target itself.
 *
 * @category targets
 * @since 0.3.0
 */
export const target: Target<typeof Options> = {
  name: "android",
  options: Options,
  // The resources and accessors together express every selector and
  // default function; what Android's ICU can't format as `Intl` does is
  // reported by `check`.
  capabilities: {
    selectors: "any",
    hasExactKeys: true,
    functions: "all",
    markup: "keep",
    hasAccessors: true,
  },
  emit: (project, options) => files(project, options),
  check: (message, options) => [
    ...checkNative(
      message,
      dispatchesOf(message, resourceOptions(options, options.kotlin !== false)),
      limits,
    ),
    ...(options.markup === "html" ? markupProblems(message) : []),
  ],
  accessors: (id, options) => {
    const name = resourceName(`${options.prefix}${id}`);
    return [
      `string.${name}`,
      `plurals.${name}`,
      `string/${name}`,
      `plurals/${name}`,
      ...(options.kotlin === false ? [] : accessorNames(id)),
    ];
  },
};

/**
 * Lists the Android target in a config:
 * `targets: [android({ kotlin: { package: "com.example.l10n" } })]`.
 *
 * @category constructors
 * @since 0.3.0
 */
export const android: (options: typeof Options.Encoded) => Config.Target<typeof Options> =
  make(target);
