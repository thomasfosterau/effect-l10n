import { Diagnostic, TargetFailed } from "@thomasfosterau/effect-l10n/Diagnostic";
import { Located, Position } from "@thomasfosterau/effect-l10n/Report";
import { assert, describe, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as TerminalCapabilities from "effect/cli/TerminalCapabilities";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Str from "effect/String";
import * as TestConsole from "effect/testing/TestConsole";
import * as Output from "./Output";

const located = (severity: "error" | "warning") =>
  new Located({
    diagnostic: new Diagnostic({
      severity,
      reason: new TargetFailed({ target: "web", details: "broken" }),
      file: "src/app.messages.ts",
    }),
    start: new Position({ line: 3, column: 8 }),
    end: new Position({ line: 3, column: 10 }),
    excerpt: ['  oops("{$name")'],
  });

/** `text` without its SGR escapes. */
const stripAnsi = (text: string) =>
  Arr.join(
    Arr.map(Str.split(text, "\u001B["), (part, i) => (i === 0 ? part : part.replace(/^\d+m/, ""))),
    "",
  );

const withColour = (canColor: boolean) =>
  Layer.mergeAll(
    TestConsole.layer,
    Output.layer,
    Layer.succeed(TerminalCapabilities.TerminalCapabilities, {
      canColor,
      canAnimate: false,
      canPrompt: false,
    }),
  );

const stderr = Effect.map(TestConsole.errorLines, (lines) =>
  Arr.join(Arr.map(lines, String), "\n"),
);

describe("Output", () => {
  it("colours code frames for a terminal, and leaves them plain otherwise", () => {
    const findings = [located("error"), located("warning")];
    const plain = Output.pretty(findings, false);
    const coloured = Output.pretty(findings, true);
    assert.notStrictEqual(coloured, plain);
    assert.strictEqual(stripAnsi(coloured), plain);
    assert.include(coloured, "\u001B[31merror[target-failed]\u001B[39m");
    assert.include(coloured, "\u001B[33mwarning[target-failed]\u001B[39m");
  });

  it.layer(withColour(true))((scoped) =>
    scoped.effect("prefixes errors and warnings, coloured when it can", () =>
      Effect.gen(function* () {
        yield* Effect.logError("broken");
        yield* Effect.logWarning("careful");
        yield* Effect.logInfo("done", 2);
        assert.strictEqual(
          yield* stderr,
          "\u001B[1m\u001B[31merror:\u001B[39m\u001B[22m broken\n\u001B[1m\u001B[33mwarning:\u001B[39m\u001B[22m careful\ndone 2",
        );
      }),
    ),
  );

  it.layer(withColour(false))((scoped) =>
    scoped.effect("reports a defect with its cause, and nothing for problems already printed", () =>
      Effect.gen(function* () {
        yield* Output.reportFailure(Cause.die("boom"));
        yield* Output.reportFailure(
          Cause.fail(new Output.ProblemsFound({ errors: 1, warnings: 0 })),
        );
        yield* Output.reportFailure(Cause.interrupt());
        const text = yield* stderr;
        assert.match(text, /^error: .*boom/);
        assert.notInclude(text, "1 error");
      }),
    ),
  );
});
