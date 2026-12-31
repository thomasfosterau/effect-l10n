/**
 * A TypeScript language-service plugin for the MessageFormat 2 text in
 * `Message.make`, `Translation.make` and `Translation.partial`: errors as you
 * type, a preview on hover, and completion of variables and functions. The
 * package's main module is {@link init}, for `compilerOptions.plugins`.
 *
 * @since 0.3.0
 */
import * as Array from "effect/Array";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Option from "effect/Option";
import type ts from "typescript";
import { completions } from "./internal/completions";
import { embedded, messageAt, offsetOf, positionOf, type Embedded } from "./internal/embedded";
import { marks } from "./internal/marks";
import { decodeOptions, defaults, type Options } from "./internal/options";
import { hover } from "./internal/hover";
import { layer, services, type Services } from "./internal/services";

/** TypeScript numbers its diagnostics; ours have names, so they share one. */
const code = 10_646;

/** The message texts in a file. */
const messagesOf = (
  typescript: typeof ts,
  service: ts.LanguageService,
  fileName: string,
): ReadonlyArray<Embedded> =>
  Option.match(Option.fromUndefinedOr(service.getProgram()?.getSourceFile(fileName)), {
    onNone: () => [],
    onSome: (file) => embedded(typescript, file),
  });

const diagnosticsOf = (
  typescript: typeof ts,
  service: ts.LanguageService,
  fileName: string,
  options: Options,
  functions: Services["registry"]["functions"],
): ReadonlyArray<ts.Diagnostic> => {
  const file = service.getProgram()?.getSourceFile(fileName);
  return Array.map(
    marks(messagesOf(typescript, service, fileName), options, functions),
    (mark) => ({
      category:
        mark.severity === "error"
          ? typescript.DiagnosticCategory.Error
          : typescript.DiagnosticCategory.Warning,
      code,
      file,
      start: mark.start,
      length: mark.end - mark.start,
      messageText: `${mark.message} (${mark.code})`,
      source: "effect-l10n",
    }),
  );
};

const quickInfoOf = (
  typescript: typeof ts,
  message: Embedded,
  options: Options,
  formatter: Services["formatter"],
): Option.Option<ts.QuickInfo> =>
  Option.map(hover(message, options, formatter), (text) => ({
    kind: typescript.ScriptElementKind.string,
    kindModifiers: "",
    textSpan: { start: message.start, length: message.end - message.start },
    displayParts: [],
    // Editors read documentation as Markdown.
    documentation: [{ kind: "text", text }],
  }));

const completionsOf = (
  typescript: typeof ts,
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
export const init = (modules: { readonly typescript: typeof ts }): ts.server.PluginModule => {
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
