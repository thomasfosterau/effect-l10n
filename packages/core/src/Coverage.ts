/**
 * How much of a project is translated, locale by locale.
 *
 * @since 0.3.0
 */
import * as Array from "effect/Array";
import * as HashSet from "effect/HashSet";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { Reason } from "./Diagnostic";
import { chainsOf, partialOf, sourcesOf } from "./internal/projectSources";
import type { Project } from "./Project";
import { index, resolve, validateAll } from "./Translation";

/**
 * What a locale shows for the project's translatable messages, each counted
 * once. A message a locale inherits counts by the translation it inherits.
 *
 * @category models
 * @since 0.3.0
 */
export class Coverage extends Schema.Class<Coverage, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-l10n/Coverage",
)({
  locale: Schema.String,
  /** Messages with a current translation, or the source text a regional variant inherits. */
  translated: Schema.Int,
  /** Messages with a current translation still in state `new`, such as an unreviewed draft. */
  new: Schema.Int,
  /** Messages whose source changed after they were translated. */
  stale: Schema.Int,
  /** Messages without a translation. */
  missing: Schema.Int,
}) {
  /** Every translatable message. */
  get total(): number {
    return this.translated + this.new + this.stale + this.missing;
  }

  /** The share with a current translation, `new` or not, from 0 to 100. */
  get percent(): number {
    return this.total === 0 ? 100 : ((this.translated + this.new) / this.total) * 100;
  }
}

const keyOf = (locale: string, messageId: string) => `${locale}\u0000${messageId}`;

/**
 * The coverage of each locale the project serves besides the source, or of
 * `locales`. It doesn't depend on the severities the project gives findings.
 * Messages marked `doNotTranslate` aren't counted, nor are any that don't
 * parse.
 *
 * @category queries
 * @since 0.3.0
 */
export const make = (
  project: Project,
  locales: ReadonlyArray<string> = project.locales,
): ReadonlyArray<Coverage> => {
  const sources = Array.filter(sourcesOf(project), (source) => !source.doNotTranslate);
  const indexed = index(project.translations);
  const served = Record.toEntries(project.fallbacks);
  const partial = partialOf(project);
  const found = validateAll(sources, project.translations, {
    sourceLocale: project.sourceLocale,
    chains: chainsOf(project),
    partial,
  });
  const stale = HashSet.fromIterable(
    Array.filterMap(found, (diagnostic) =>
      Reason.guards.StaleTranslation(diagnostic.reason) &&
      diagnostic.locale !== undefined &&
      diagnostic.messageId !== undefined
        ? Result.succeed(keyOf(diagnostic.locale, diagnostic.messageId))
        : Result.failVoid,
    ),
  );
  const covered = Array.filter(
    served,
    ([locale]) => locale !== project.sourceLocale && Array.contains(locales, locale),
  );
  return Array.map(covered, ([locale, chain]) => {
    const parents = Array.filter(chain, (each) => each !== project.sourceLocale);
    // Only a chain of regional variants and layers means to show the source text.
    const inheritsSource = Array.every(parents, (each) => Array.contains(partial, each));
    const kinds = Array.map(sources, (source) =>
      Option.match(resolve(indexed, source.id, parents), {
        onNone: () => (inheritsSource ? "translated" : "missing"),
        onSome: (translation) =>
          Match.value(translation.state).pipe(
            Match.when(
              (state) =>
                state === "stale" || HashSet.has(stale, keyOf(translation.locale, source.id)),
              () => "stale" as const,
            ),
            Match.when("new", () => "new" as const),
            Match.orElse(() => "translated" as const),
          ),
      }),
    );
    const count = (kind: (typeof kinds)[number]) => Array.countBy(kinds, (each) => each === kind);
    return new Coverage({
      locale,
      translated: count("translated"),
      new: count("new"),
      stale: count("stale"),
      missing: count("missing"),
    });
  });
};
