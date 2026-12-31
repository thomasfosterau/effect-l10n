// Loads the project's modules with Node's `import()`, which keeps a module
// for the life of the process. So that an edit to a module counts whatever
// imports it, each load gives the project's own modules new URLs, and notes
// which files they are.
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Loaded } from "@thomasfosterau/effect-l10n/bundler/Session";
import * as ModuleLoader from "@thomasfosterau/effect-l10n/ModuleLoader";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as MutableHashSet from "effect/MutableHashSet";
import * as MutableRef from "effect/MutableRef";
import * as String from "effect/String";

const loads = MutableRef.make(0);

const isRelative = (specifier: string) => /^(?:\.\.?\/|\/|#|file:)/.test(specifier);

/**
 * Whether an import is of the project's own code: not a package's, which must
 * stay the one copy that everything shares, unless the package is another
 * TypeScript one in the workspace.
 */
const isOwn = (specifier: string, url: string) =>
  !url.includes("/node_modules/") && (isRelative(specifier) || /\.[cm]?ts$/.test(url));

const withoutQuery = (url: string) => url.replace(/[?#].*$/, "");

/** Notes the files that modules of the load `tag` import, tagging the project's own. */
const track = (tag: string, files: MutableHashSet.MutableHashSet<string>) =>
  Effect.sync(() =>
    registerHooks({
      resolve: (specifier, context, nextResolve) => {
        const resolved = nextResolve(specifier, context);
        const isOurs = String.endsWith(tag)(context.parentURL ?? "");
        if (!isOurs || !resolved.url.startsWith("file:")) return resolved;
        const url = withoutQuery(resolved.url);
        MutableHashSet.add(files, fileURLToPath(url));
        return isOwn(specifier, url) ? { ...resolved, url: `${url}${tag}` } : resolved;
      },
    }),
  );

const normalize = String.replaceAll("\\", "/");

/** Runs a module's file, and the project's modules it imports, afresh. */
export const importModule = (file: string): Effect.Effect<Loaded> =>
  Effect.suspend(() => {
    const tag = `?effect-l10n=${MutableRef.incrementAndGet(loads)}`;
    const files = MutableHashSet.make(file);
    return Effect.acquireUseRelease(
      track(tag, files),
      () => Effect.result(ModuleLoader.importUrl(file, `${pathToFileURL(file).href}${tag}`)),
      (hooks) => Effect.sync(() => hooks.deregister()),
    ).pipe(
      Effect.map((exports) => ({
        exports,
        files: Array.map(Array.fromIterable(files), normalize),
      })),
    );
  });
