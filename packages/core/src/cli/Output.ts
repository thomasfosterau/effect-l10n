/**
 * What the CLI prints: diagnostics on stdout in the chosen format, and a
 * plain logger on stderr for progress, summaries and failures, coloured
 * when the terminal can show colour.
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as CliError from "effect/cli/CliError";
import * as TerminalCapabilities from "effect/cli/TerminalCapabilities";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import { format as inspect } from "effect/Formatter";
import * as Logger from "effect/Logger";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import type { BuildResult } from "../compiler/Compiler";
import type { Coverage } from "../Coverage";
import * as Report from "../Report";

/**
 * How diagnostics are printed: `pretty` code frames, a `json` array, or
 * `github` Actions annotations.
 *
 * @category models
 * @since 0.1.0
 */
export type Format = "pretty" | "json" | "github";

/**
 * The build found errors. They have been printed, so the CLI exits with 1
 * without printing more.
 *
 * @category errors
 * @since 0.1.0
 */
export class ProblemsFound extends Schema.TaggedError<
  ProblemsFound,
  { readonly brand: unique symbol }
>()("ProblemsFound", { errors: Schema.Int, warnings: Schema.Int }) {
  override get message(): string {
    return counts(this.errors, this.warnings);
  }
}

const sgr = (open: number, close: number) => (text: string) =>
  `\u001B[${open}m${text}\u001B[${close}m`;

const style = {
  bold: sgr(1, 22),
  dim: sgr(2, 22),
  red: sgr(31, 39),
  yellow: sgr(33, 39),
  blue: sgr(34, 39),
  green: sgr(32, 39),
};

const severityColour = (severity: string) => (severity === "error" ? style.red : style.yellow);

/** Colours one line of `Report.text`, keeping the severity of the finding it is in. */
const colourLine = (severity: string, line: string): string =>
  Match.value(line).pipe(
    Match.when(
      (text) => /^(error|warning)\[/.test(text),
      (text) =>
        text.replace(/^(\w+\[[^\]]+\])(:.*)$/, (_, head: string, rest: string) =>
          style.bold(`${severityColour(severity)(head)}${rest}`),
        ),
    ),
    Match.when(
      (text) => String.startsWith("  -->")(text),
      (text) => `  ${style.blue("-->")}${text.slice(5)}`,
    ),
    Match.orElse((text) =>
      text.replace(/^(\s*\d*\s*\|)(.*)$/, (_, gutter: string, rest: string) =>
        /^\s*\^+$/.test(rest)
          ? `${style.blue(gutter)}${severityColour(severity)(rest)}`
          : `${style.blue(gutter)}${rest}`,
      ),
    ),
  );

/**
 * `Report.text`, coloured for a terminal: the severity and code in red or
 * yellow, the location and gutter in blue, the carets in the finding's
 * colour.
 *
 * @category rendering
 * @since 0.1.0
 */
export const pretty = (located: ReadonlyArray<Report.Located>, colour: boolean): string =>
  colour
    ? Array.join(
        Array.map(located, (left) =>
          Array.join(
            Array.map(String.split(String.trimEnd(Report.text([left])), "\n"), (line) =>
              colourLine(left.diagnostic.severity, line),
            ),
            "\n",
          ),
        ),
        "\n\n",
      ) + (Array.isReadonlyArrayEmpty(located) ? "" : "\n")
    : Report.text(located);

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** "1 error and 2 warnings", or "no problems". */
const counts = (errors: number, warnings: number): string =>
  Option.getOrElse(
    Option.liftPredicate(
      Array.join(
        Array.getSomes([
          Option.map(
            Option.liftPredicate(errors, (count) => count > 0),
            (count) => plural(count, "error"),
          ),
          Option.map(
            Option.liftPredicate(warnings, (count) => count > 0),
            (count) => plural(count, "warning"),
          ),
        ]),
        " and ",
      ),
      String.isNonEmpty,
    ),
    () => "no problems",
  );

/**
 * Prints findings to stdout in `format`: nothing when there are none,
 * except an empty JSON array.
 *
 * @category rendering
 * @since 0.1.0
 */
export const print = Effect.fn("Output.print")(function* (
  format: Format,
  located: ReadonlyArray<Report.Located>,
) {
  const { canColor } = yield* TerminalCapabilities.TerminalCapabilities;
  const rendered = Match.value(format).pipe(
    Match.when("json", () => Report.json(located)),
    Match.when("github", () => Report.github(located)),
    Match.when("pretty", () => pretty(located, canColor)),
    Match.exhaustive,
  );
  if (format === "json" || !Array.isReadonlyArrayEmpty(located)) {
    yield* Console.log(String.trimEnd(rendered));
  }
});

/**
 * Prints a build's findings to stdout in `format`, logs its summary, and
 * fails with {@link ProblemsFound} if any finding is an error. `wrote`
 * says whether the build wrote its output (`compile`) or only checked it
 * (`validate`).
 *
 * @category rendering
 * @since 0.1.0
 */
export const present = Effect.fn("Output.present")(function* (
  format: Format,
  result: BuildResult,
  located: ReadonlyArray<Report.Located>,
  wrote: boolean,
) {
  const { canColor } = yield* TerminalCapabilities.TerminalCapabilities;
  yield* print(format, located);
  if (wrote) {
    yield* Effect.forEach(
      result.targets,
      (target) =>
        Effect.logInfo(
          `${target.target} → ${target.directory}: ${
            !target.emitted
              ? "not emitted"
              : Array.isReadonlyArrayEmpty(target.written) &&
                  Array.isReadonlyArrayEmpty(target.removed)
                ? "unchanged"
                : `${plural(target.written.length, "file")} written, ${target.removed.length} removed`
          }`,
        ),
      { concurrency: 1, discard: true },
    );
  }
  const errors = Array.filter(result.all, (diagnostic) => diagnostic.severity === "error").length;
  const warnings = result.all.length - errors;
  const { project } = result;
  const summary = `${wrote ? "Compiled" : "Checked"} ${plural(project.messages.length, "message")} in ${plural(project.locales.length, "locale")} for ${
    Array.isReadonlyArrayEmpty(result.targets)
      ? "no targets"
      : Array.join(
          Array.map(result.targets, (target) => target.target),
          ", ",
        )
  }: ${counts(errors, warnings)}.`;
  yield* errors > 0
    ? Effect.logError(summary)
    : Effect.logInfo(canColor ? style.green(summary) : summary);
  return yield* errors > 0 ? Effect.fail(new ProblemsFound({ errors, warnings })) : Effect.void;
});

const CoverageJson = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      locale: Schema.String,
      percent: Schema.Finite,
      total: Schema.Int,
      translated: Schema.Int,
      new: Schema.Int,
      stale: Schema.Int,
      missing: Schema.Int,
    }),
  ),
  { space: 2 },
);

/** Rounded down, so that only a locale with nothing left to do reads as 100%. */
const wholePercent = (coverage: Coverage) => Math.floor(coverage.percent);

/**
 * Prints each locale's coverage to stdout: a JSON array for `json`, and a
 * table otherwise.
 *
 * @category rendering
 * @since 0.3.0
 */
export const printCoverage = Effect.fn("Output.printCoverage")(function* (
  format: Format,
  coverage: ReadonlyArray<Coverage>,
) {
  if (format === "json") {
    const rows = Array.map(coverage, (each) => ({
      locale: each.locale,
      percent: wholePercent(each),
      total: each.total,
      translated: each.translated,
      new: each.new,
      stale: each.stale,
      missing: each.missing,
    }));
    return yield* Console.log(yield* Schema.encodeEffect(CoverageJson)(rows).pipe(Effect.orDie));
  }
  const header = ["Locale", "Coverage", "Translated", "New", "Stale", "Missing"];
  const rows = Array.map(coverage, (each) => [
    each.locale,
    `${wholePercent(each)}%`,
    `${each.translated}`,
    `${each.new}`,
    `${each.stale}`,
    `${each.missing}`,
  ]);
  const widths = Array.map(header, (title, column) =>
    Array.reduce(rows, title.length, (width, row) => Math.max(width, row[column]?.length ?? 0)),
  );
  const line = (cells: ReadonlyArray<string>) =>
    Array.join(
      Array.map(Array.zip(cells, widths), ([cell, width], column) =>
        column === 0 ? String.padEnd(width)(cell) : String.padStart(width)(cell),
      ),
      "  ",
    );
  const { canColor } = yield* TerminalCapabilities.TerminalCapabilities;
  const title = line(header);
  return yield* Console.log(
    Array.join([canColor ? style.bold(title) : title, ...Array.map(rows, line)], "\n"),
  );
});

/**
 * A logger for a terminal: each message as it is, prefixed `error:` or
 * `warning:` at those levels, debug and trace messages dimmed, on stderr.
 */
const logger: Logger.Logger<unknown, void> = Logger.withConsoleError(
  Logger.make(({ message, logLevel, fiber }) => {
    const { canColor } = fiber.getRef(TerminalCapabilities.TerminalCapabilities);
    const paint = (transform: (text: string) => string) => (text: string) =>
      canColor ? transform(text) : text;
    const text = Array.join(
      Array.map(Array.ensure(message), (part) => (Predicate.isString(part) ? part : inspect(part))),
      " ",
    );
    return Match.value(logLevel).pipe(
      Match.whenOr(
        "Error",
        "Fatal",
        () => `${paint((target) => style.bold(style.red(target)))("error:")} ${text}`,
      ),
      Match.when(
        "Warn",
        () => `${paint((target) => style.bold(style.yellow(target)))("warning:")} ${text}`,
      ),
      Match.whenOr("Debug", "Trace", () => paint(style.dim)(text)),
      Match.orElse(() => text),
    );
  }),
);

/**
 * The CLI's logger, replacing the default one: each message as it is,
 * prefixed `error:` or `warning:` at those levels, debug and trace messages
 * dimmed, on stderr.
 *
 * @category logging
 * @since 0.1.0
 */
export const layer = Logger.layer([logger]);

const hasMessage = (input: unknown): input is { readonly _tag: string; readonly message: string } =>
  Predicate.hasProperty(input, "_tag") &&
  Predicate.isString(input._tag) &&
  Predicate.hasProperty(input, "message") &&
  Predicate.isString(input.message);

/**
 * Reports why the CLI failed, once: nothing for an interruption, a usage
 * error (which `effect/cli` has printed with the help) or
 * {@link ProblemsFound}; the message of a known failure, such as a
 * `ConfigError`; and `Cause.pretty` for anything else.
 *
 * @category logging
 * @since 0.1.0
 */
export const reportFailure = <E>(cause: Cause.Cause<E>): Effect.Effect<void> =>
  Cause.hasInterruptsOnly(cause)
    ? Effect.void
    : Option.match(Cause.findErrorOption(cause), {
        onNone: () => Effect.logError(Cause.pretty(cause)),
        onSome: (error) =>
          Predicate.isTagged(error, "ProblemsFound") || CliError.isCliError(error)
            ? Effect.void
            : Effect.logError(hasMessage(error) ? error.message : Cause.pretty(cause)),
      });
