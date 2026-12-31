/**
 * A TypeScript language-service plugin for the MessageFormat 2 text in
 * `Message.make`, `Translation.make` and `Translation.partial`: errors as you
 * type, a preview on hover, and completion of variables and functions. The
 * package's main module is {@link init}, for `compilerOptions.plugins`.
 *
 * @since 0.3.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Formatter } from "@thomasfosterau/effect-l10n/messageformat/Formatter";
import {
  DraftFunctions,
  FunctionRegistry,
} from "@thomasfosterau/effect-l10n/messageformat/FunctionRegistry";
import type ts from "typescript";
import { completions } from "./internal/completions";
import {
  embedded,
  messageAt,
  offsetOf,
  positionOf,
  type Embedded,
  type TypeScript,
} from "./internal/embedded";
import { findings, valid } from "./internal/findings";
import { preview, type Row } from "./internal/preview";

/** The plugin's options, beside its `name` in `compilerOptions.plugins`. */
const Options = Schema.Struct({
  /** The locale `Message.make` text is in, whose plural rules its variants are checked against. */
  sourceLocale: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("en"))),
  /** The locales a source message is previewed in; `sourceLocale` alone by default. */
  locales: Schema.optionalKey(Schema.Array(Schema.String)),
  /** The names of the project's own functions, which would otherwise be reported as unknown. */
  functions: Schema.Array(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
});

type Options = typeof Options.Type;

const defaults: Options = { sourceLocale: "en", functions: [] };

const decodeOptions = Schema.decodeUnknownOption(Options);

const services = Effect.all(
  { formatter: Formatter, registry: FunctionRegistry },
  { concurrency: 1 },
);

// Draft functions are on because every target takes them.
const layer = Formatter.layer.pipe(
  Layer.provideMerge(FunctionRegistry.layer),
  Layer.provide(Layer.succeed(DraftFunctions, true)),
);

/** TypeScript numbers its diagnostics; ours have names, so they share one. */
const code = 10_646;

const table = (locale: string, rows: ReadonlyArray<Row>): string => {
  const width = Math.max(...Array.map(rows, ({ keys }) => keys.length), 0);
  return Array.join(
    Array.map(
      rows,
      ({ keys, text }) => `${locale}  ${width === 0 ? "" : `${keys.padEnd(width)}  `}${text}`,
    ),
    "\n",
  );
};

type Services = Effect.Success<typeof services>;

/** The message texts in a file. */
const messagesOf = (
  typescript: TypeScript,
  service: ts.LanguageService,
  fileName: string,
): ReadonlyArray<Embedded> =>
  Option.match(Option.fromUndefinedOr(service.getProgram()?.getSourceFile(fileName)), {
    onNone: () => [],
    onSome: (file) => embedded(typescript, file),
  });

const diagnosticsOf = (
  typescript: TypeScript,
  service: ts.LanguageService,
  fileName: string,
  options: Options,
  functions: Services["registry"]["functions"],
): ReadonlyArray<ts.Diagnostic> => {
  const file = service.getProgram()?.getSourceFile(fileName);
  return Array.flatMap(messagesOf(typescript, service, fileName), (message) =>
    Array.map(
      findings(message.text, {
        locale: Option.getOrElse(message.locale, () => options.sourceLocale),
        functions,
        custom: options.functions,
      }),
      (finding) => {
        const start = positionOf(message, finding.start);
        return {
          category:
            finding.severity === "error"
              ? typescript.DiagnosticCategory.Error
              : typescript.DiagnosticCategory.Warning,
          code,
          file,
          start,
          // At the end of the text, the closing quote is marked.
          length: Math.max(positionOf(message, finding.end) - start, 1),
          messageText: `${finding.message} (${finding.code})`,
          source: "effect-l10n",
        };
      },
    ),
  );
};

const quickInfoOf = (
  typescript: TypeScript,
  message: Embedded,
  options: Options,
  formatter: Services["formatter"],
): Option.Option<ts.QuickInfo> =>
  Option.map(valid(message.text), (model) => {
    const locales = Option.match(message.locale, {
      onNone: () => options.locales ?? [options.sourceLocale],
      onSome: Array.of,
    });
    const rows = Array.map(locales, (locale) => table(locale, preview(formatter, model, locale)));
    return {
      kind: typescript.ScriptElementKind.string,
      kindModifiers: "",
      textSpan: { start: message.start, length: message.end - message.start },
      displayParts: [],
      // Editors read documentation as Markdown.
      documentation: [{ kind: "text", text: `\`\`\`text\n${Array.join(rows, "\n")}\n\`\`\`` }],
    };
  });

const completionsOf = (
  typescript: TypeScript,
  message: Embedded,
  position: number,
  options: Options,
  functions: Services["registry"]["functions"],
): Option.Option<ts.CompletionInfo> =>
  Option.map(
    completions(message.text, offsetOf(message, position), {
      params: message.params,
      functions,
      custom: options.functions,
    }),
    ({ start, entries }) => {
      const from = positionOf(message, start);
      return {
        isGlobalCompletion: false,
        isMemberCompletion: false,
        isNewIdentifierLocation: false,
        entries: Array.map(entries, ({ kind, name }) => ({
          name,
          kind:
            kind === "variable"
              ? typescript.ScriptElementKind.variableElement
              : typescript.ScriptElementKind.functionElement,
          sortText: name,
          replacementSpan: { start: from, length: position - from },
        })),
      };
    },
  );

/**
 * What tsserver calls to load the plugin: wraps the language service of each
 * project that lists it.
 *
 * @category constructors
 * @since 0.3.0
 */
export const init = (modules: { readonly typescript: TypeScript }): ts.server.PluginModule => {
  const { typescript } = modules;
  const { formatter, registry } = ManagedRuntime.make(layer).runSync(services);
  return {
    create: ({ config, languageService, project }) => {
      const options = Option.getOrElse(decodeOptions(config), () => {
        project.projectService.logger.info("effect-l10n: the plugin's options are not valid");
        return defaults;
      });
      const at = (fileName: string, position: number) =>
        messageAt(messagesOf(typescript, languageService, fileName), position);
      return {
        ...languageService,
        getSemanticDiagnostics: (fileName) => [
          ...languageService.getSemanticDiagnostics(fileName),
          ...diagnosticsOf(typescript, languageService, fileName, options, registry.functions),
        ],
        getQuickInfoAtPosition: (fileName, position, ...rest) =>
          Option.getOrElse(
            Option.flatMap(at(fileName, position), (message) =>
              quickInfoOf(typescript, message, options, formatter),
            ),
            () => languageService.getQuickInfoAtPosition(fileName, position, ...rest),
          ),
        getCompletionsAtPosition: (fileName, position, ...rest) =>
          Option.getOrElse(
            Option.flatMap(at(fileName, position), (message) =>
              completionsOf(typescript, message, position, options, registry.functions),
            ),
            () => languageService.getCompletionsAtPosition(fileName, position, ...rest),
          ),
      };
    },
  };
};
