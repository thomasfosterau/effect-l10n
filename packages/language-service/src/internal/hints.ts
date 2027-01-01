/** How a message's status is shown after its text. */
import * as Array from "effect/Array";
import type { Entry } from "./report";

/** `2/3 translated`, and each locale's status to show on hover. */
export const hint = (statuses: Entry["statuses"]) => {
  const current = Array.countBy(
    statuses,
    ({ status }) => status === "translated" || status === "new",
  );
  const width = Math.max(...Array.map(statuses, ({ locale }) => locale.length));
  const rows = Array.map(statuses, ({ locale, status }) => `${locale.padEnd(width)}  ${status}`);
  return {
    label: `${current}/${statuses.length} translated`,
    tooltip: {
      kind: "markdown",
      value: `\`\`\`text\n${Array.join(rows, "\n")}\n\`\`\``,
    },
  };
};
