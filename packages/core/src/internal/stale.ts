import * as Array from "effect/Array";
import * as HashSet from "effect/HashSet";
import * as Result from "effect/Result";
import { Reason } from "../Diagnostic";
import type { Project } from "../Project";
import { type Source, validateAll } from "../Translation";
import { chainsOf, partialOf } from "./projectSources";

const keyOf = (locale: string, messageId: string) => `${locale}\u0000${messageId}`;

/**
 * Whether a locale's own translation of a message is stale: its file says
 * so, or the text or context it was made from has changed.
 */
export const staleIn = (
  project: Project,
  sources: ReadonlyArray<Source>,
): ((locale: string, messageId: string) => boolean) => {
  const found = validateAll(sources, project.translations, {
    sourceLocale: project.sourceLocale,
    chains: chainsOf(project),
    partial: partialOf(project),
  });
  const stale = HashSet.fromIterable([
    ...Array.filterMap(found, (diagnostic) =>
      Reason.guards.StaleTranslation(diagnostic.reason) &&
      diagnostic.locale !== undefined &&
      diagnostic.messageId !== undefined
        ? Result.succeed(keyOf(diagnostic.locale, diagnostic.messageId))
        : Result.failVoid,
    ),
    ...Array.filterMap(project.translations, ({ locale, messageId, state }) =>
      state === "stale" ? Result.succeed(keyOf(locale, messageId)) : Result.failVoid,
    ),
  ]);
  return (locale, messageId) => HashSet.has(stale, keyOf(locale, messageId));
};
