import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import type { Project } from "../Project";
import type { Source, Translation } from "../Translation";
import { optionalKey } from "./optional";

/** A project's messages as translations are checked against them: those that parsed. */
export const sourcesOf = (project: Project): ReadonlyArray<Source> =>
  Array.filterMap(project.messages, (message) =>
    message.model === undefined
      ? Result.failVoid
      : Result.succeed({
          id: message.id,
          source: message.message.source,
          message: message.model,
          doNotTranslate: message.message.doNotTranslate ?? false,
          ...optionalKey("maxLength", Option.fromUndefinedOr(message.message.maxLength)),
          ...optionalKey("context", Option.fromUndefinedOr(message.message.context)),
        }),
  );

/**
 * Each served locale's fallback chain, and each layer's. A layer isn't
 * served, so its chain is what follows it in a chain that passes through it.
 */
export const chainsOf = (
  project: Project,
): Record.ReadonlyRecord<string, ReadonlyArray<string>> => {
  const served = Record.toEntries(project.fallbacks);
  const layers = Array.filterMap(project.layers, (layer) =>
    Result.fromOption(
      Array.findFirst(served, ([, chain]) =>
        Option.map(
          Array.findFirstIndex(chain, (locale) => locale === layer),
          (at) => [layer, Array.drop(chain, at)] as const,
        ),
      ),
      () => layer,
    ),
  );
  return { ...project.fallbacks, ...Record.fromEntries(layers) };
};

/** The locales that hold only what differs from their chain. */
export const partialOf = (project: Project): ReadonlyArray<string> => [
  ...Record.keys(project.variants),
  ...project.layers,
];

/** Whether a translation is in a TypeScript module, which nothing here can write. */
export const inModule = (translation: Translation): boolean =>
  translation.file?.endsWith(".ts") ?? false;
