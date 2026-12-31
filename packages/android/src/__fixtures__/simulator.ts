// Runs a message as an Android app would, from the emitted resource files:
// it follows the accessor's decisions, reads the resource as aapt2 and
// `Resources` do, and fills in values formatted by the reference formatter.
// The Kotlin formatting of those values is checked by the example's tests.
import {
  categoryOf,
  evaluate,
  formatArgs,
  type Inputs,
  type Resource,
  ResourceBody,
  resolveSelector,
  selectionOf,
  typesOf,
} from "@thomasfosterau/effect-l10n/compiler/internal/native";
import * as Lowering from "@thomasfosterau/effect-l10n/compiler/Lowering";
import type { FileTree } from "@thomasfosterau/effect-l10n/compiler/Target";
import { androidQualifier, Locale } from "@thomasfosterau/effect-l10n/Locale";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import type { Options } from "../AndroidTarget";
import { type Compiled, compile } from "../internal/resources";
import { resourceOptions } from "../internal/strings";

export class SimulationFailed extends Schema.TaggedError<
  SimulationFailed,
  { readonly brand: unique symbol }
>()("SimulationFailed", { details: Schema.String }) {}

const entities: Record.ReadonlyRecord<string, string> = { lt: "<", gt: ">", amp: "&" };

const escaped: Record.ReadonlyRecord<string, string> = { n: "\n", t: "\t" };

/** An element's text as `Resources.getText` returns it. */
export const readText = (xml: string): string => {
  const text = xml.replaceAll(/&(\w+);/g, (_, name: string) => entities[name] ?? "");
  // aapt2 trims and collapses whitespace that isn't escaped or quoted.
  return text
    .replaceAll(/\s+/g, " ")
    .replaceAll(/^ | $/g, "")
    .replaceAll(/(?<!\\)((?:\\\\)*)"/g, "$1")
    .replaceAll(/\\(?:u([0-9A-Fa-f]{4})|(.))/gsu, (_, hex: string = "", character: string) =>
      hex === ""
        ? (escaped[character] ?? character)
        : String.fromCharCode(Number.parseInt(hex, 16)),
    );
};

/** A table's strings, and its plurals by category. */
export interface Table {
  readonly strings: Record.ReadonlyRecord<string, string>;
  readonly plurals: Record.ReadonlyRecord<string, Record.ReadonlyRecord<string, string>>;
}

const matches = (pattern: RegExp, text: string): ReadonlyArray<readonly [string, string]> =>
  Array.map(
    globalThis.Array.from(text.matchAll(pattern)),
    (match) => [match[1] ?? "", match[2] ?? ""] as const,
  );

/** A `strings.xml`. */
export const readTable = (xml: string): Table => {
  const text = xml.replaceAll(/<!--.*?-->/gs, "");
  return {
    strings: Record.fromEntries(
      Array.map(
        matches(/<string name="([^"]+)"[^>]*>([^<]*)<\/string>/g, text),
        ([name, value]) => [name, readText(value)] as const,
      ),
    ),
    plurals: Record.fromEntries(
      Array.map(
        matches(/<plurals name="([^"]+)"[^>]*>(.*?)<\/plurals>/gs, text),
        ([name, items]) =>
          [
            name,
            Record.fromEntries(
              Array.map(
                matches(/<item quantity="(\w+)">([^<]*)<\/item>/g, items),
                ([category, value]) => [category, readText(value)] as const,
              ),
            ),
          ] as const,
      ),
    ),
  };
};

/** `String.format` for the specifiers the target writes; a call without arguments formats nothing. */
const fill = (
  format: string,
  args: ReadonlyArray<string>,
): Effect.Effect<string, SimulationFailed> => {
  if (Array.isReadonlyArrayEmpty(args)) return Effect.succeed(format);
  return format.replaceAll(/%%|%\d+\$s/g, "").includes("%")
    ? Effect.fail(new SimulationFailed({ details: `unexpected specifier in ${format}` }))
    : Effect.succeed(
        format.replaceAll(/%%|%(\d+)\$s/g, (match, index: string) =>
          match === "%%" ? "%" : (args[Number(index) - 1] ?? ""),
        ),
      );
};

const tag = Schema.decodeSync(Locale);

/** What an app has: its tables by path, and its messages by ID. */
export interface App {
  readonly bidiIsolation: Options["bidiIsolation"];
  readonly tables: Record.ReadonlyRecord<string, Table>;
  readonly messages: Record.ReadonlyRecord<string, Compiled>;
}

/** The app that emitted files and the messages they are from make. */
export const appOf = (
  files: FileTree,
  messages: ReadonlyArray<Lowering.Message>,
  options: Pick<Options, "bidiIsolation" | "markup">,
): App => ({
  bidiIsolation: options.bidiIsolation,
  tables: Record.map(
    Record.filter(files, (_, path) => path.endsWith("/strings.xml")),
    (xml) => readTable(xml),
  ),
  messages: Record.fromEntries(
    Array.map(
      messages,
      (message) => [message.id, compile(message, resourceOptions(options), "")] as const,
    ),
  ),
});

const missing = (details: string) => () => new SimulationFailed({ details });

/** A message's text in a locale, as the generated Kotlin would return it. */
export const simulate = Effect.fn("simulate")(function* (
  app: App,
  id: string,
  locale: string,
  params: Inputs,
) {
  const compiled = yield* Effect.fromOption(Record.get(app.messages, id)).pipe(
    Effect.mapError(missing(`no ${id}`)),
  );
  const { message, names, plurals, locales } = compiled;
  const resource: Resource = yield* Effect.fromOption(
    Option.flatMap(Record.get(locales, locale), ({ dispatch }) =>
      evaluate(message, locale, dispatch, params),
    ),
  ).pipe(Effect.mapError(missing(`no branch of ${id} in ${locale}`)));
  const table =
    app.tables[`res/values-${androidQualifier(tag(locale))}/strings.xml`] ??
    app.tables["res/values/strings.xml"];
  const name = names[resource.key] ?? "";
  const lowered = message.locales[locale];
  const declarations = lowered?.declarations ?? [];
  const spoken = lowered === undefined ? locale : Lowering.formatLocale(lowered);
  const text = Array.contains(plurals, resource.key)
    ? table?.plurals[name]?.[
        ResourceBody.$match(resource.body, {
          Text: () => "other",
          Plural: ({ selector }) =>
            categoryOf(
              selector,
              selectionOf(
                resolveSelector(declarations, Record.keys(typesOf(message)), selector.name),
                Record.mapKeys(params, (key) => key.normalize("NFC")),
              ),
              spoken,
            ),
        })
      ]
    : table?.strings[name];
  const found = yield* Effect.fromOption(Option.fromUndefinedOr(text)).pipe(
    Effect.mapError(missing(`no ${name} in ${locale}`)),
  );
  return yield* fill(found, yield* formatArgs(resource, spoken, params, app.bidiIsolation));
});
