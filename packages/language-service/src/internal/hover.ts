import * as Array from "effect/Array";
import * as Option from "effect/Option";
import type { Embedded } from "./embedded";
import { valid } from "./findings";
import type { Settings } from "./options";
import { preview, type Row } from "./preview";
import type { Services } from "./services";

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

/** A message's preview, as Markdown: a row for each locale and variant. */
export const hover = (
  message: Embedded,
  settings: Settings,
  formatter: Services["formatter"],
): Option.Option<string> =>
  Option.map(valid(message.text), (model) => {
    const locales = Option.match(message.locale, {
      onNone: () => settings.locales,
      onSome: Array.of,
    });
    const rows = Array.map(locales, (locale) => table(locale, preview(formatter, model, locale)));
    return `\`\`\`text\n${Array.join(rows, "\n")}\n\`\`\``;
  });
