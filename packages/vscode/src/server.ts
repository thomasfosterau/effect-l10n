import * as Option from "effect/Option";
// oxlint-disable-next-line effect/avoid-node-imports -- only Node knows how it resolves a package
import { createRequire } from "node:module";

/** The language server that a file, such as a project's `package.json`, would import. */
export const serverFor: (file: string) => Option.Option<string> = Option.liftThrowable(
  (file: string) =>
    createRequire(file).resolve("@thomasfosterau/effect-l10n-language-service/server"),
);
