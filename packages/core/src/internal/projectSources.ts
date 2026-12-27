import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type { Project } from "../Project";
import type { Source } from "../Translation";
import { optionalKey } from "./optional";

/** A project's messages as translations are checked against them: those that parsed. */
export const sourcesOf = (project: Project): ReadonlyArray<Source> =>
  Arr.filterMap(project.messages, (message) =>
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
