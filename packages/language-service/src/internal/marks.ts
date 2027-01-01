import * as Array from "effect/Array";
import * as Option from "effect/Option";
import { positionOf, type Embedded } from "./embedded";
import { findings, type Finding } from "./findings";
import type { Settings } from "./options";
import type { Services } from "./services";

/** What is wrong with a file's messages, with each finding's place in the file. */
export const marks = (
  messages: ReadonlyArray<Embedded>,
  settings: Settings,
  functions: Services["registry"]["functions"],
): ReadonlyArray<Finding> =>
  Array.flatMap(messages, (message) =>
    Array.map(
      findings(message.text, {
        locale: Option.getOrElse(message.locale, () => settings.sourceLocale),
        functions,
        custom: settings.functions,
      }),
      (finding) => {
        const start = positionOf(message, finding.start);
        // At the end of the text, the closing quote is marked.
        return { ...finding, start, end: Math.max(positionOf(message, finding.end), start + 1) };
      },
    ),
  );
