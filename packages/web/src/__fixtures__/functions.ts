// A project's own functions, twice: as the reference formatter's
// `MessageFunction`s and as the JavaScript sources the web target embeds.
import { BadOption } from "@thomasfosterau/effect-l10n/messageformat/MessageFormatError";
import * as MessageFunction from "@thomasfosterau/effect-l10n/messageformat/MessageFunction";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

const Gender = Schema.Literals(["masculine", "feminine", "neuter"]);

/** `:x:gender`: one of three words, which it formats as is and selects exactly. */
const gender = MessageFunction.make({
  name: "x:gender",
  operand: Gender,
  options: {},
  resolve: ({ context, operand }) =>
    Result.succeed({
      type: "x:gender",
      locale: context.locale,
      dir: "auto",
      value: operand,
      options: {},
      format: Option.some(() => Result.succeed({ type: "string", value: operand })),
      select: Option.some((keys: ReadonlyArray<string>) =>
        Result.succeed({ matches: Array.filter(keys, (key) => key === operand), errors: [] }),
      ),
    }),
});

const Times = Schema.Union([
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 9 })),
  Schema.String.check(Schema.isPattern(/^[1-9]$/)).pipe(
    Schema.decodeTo(Schema.Int, SchemaTransformation.transform({ decode: Number, encode: String })),
  ),
]);

/**
 * `:x:shout`: its operand in upper case for the locale, `times` times. It
 * can't select; `times` is inherited, and `fails=format` may only be a
 * literal.
 */
const shout = MessageFunction.make({
  name: "x:shout",
  operand: Schema.Union([Schema.String, Schema.Finite]),
  options: { times: Times, fails: Schema.Literals(["never", "format"]) },
  literal: ["fails"],
  inherit: ["times"],
  resolve: ({ context, operand, options, rejected }) => {
    if (Array.contains(rejected, "times")) {
      return Result.fail(new BadOption({ function: "x:shout", option: "times" }));
    }
    const word = String(operand).toLocaleUpperCase(context.locale);
    const parts = Array.intersperse(
      Array.replicate({ type: "word", value: word }, options.times ?? 1),
      { type: "literal", value: " " },
    );
    const value = Array.join(
      Array.map(parts, (part) => part.value),
      "",
    );
    return Result.succeed({
      type: "x:shout",
      locale: context.locale,
      dir: "ltr",
      value,
      options: options.times === undefined ? {} : { times: options.times },
      format: Option.some(() =>
        options.fails === "format"
          ? Result.fail(new BadOption({ function: "x:shout", option: "fails" }))
          : Result.succeed({ type: "x:shout", value, parts }),
      ),
      select: Option.none(),
    });
  },
});

/** The reference implementations. */
export const referenceFunctions = [gender, shout];

/** The same functions as the web target's `functions` option. */
export const webFunctions = {
  "x:gender": `{
    operand: (v) => {
      if (v === "masculine" || v === "feminine" || v === "neuter") return v;
      throw new TypeError("not a gender");
    },
    resolve: ({ operand }) => ({
      type: "x:gender",
      value: operand,
      format: () => ({ type: "string", value: operand }),
      select: (keys) => keys.filter((k) => k === operand),
    }),
  }`,
  "x:shout": `{
    operand: (v) => {
      if (typeof v === "string" || (typeof v === "number" && Number.isFinite(v))) return v;
      throw new TypeError("not a word");
    },
    options: {
      times: (v) => {
        const n = typeof v === "string" && /^[1-9]$/.test(v) ? Number(v) : v;
        if (Number.isInteger(n) && n >= 1 && n <= 9) return n;
        throw new RangeError("times");
      },
      fails: (v) => {
        if (v === "never" || v === "format") return v;
        throw new RangeError("fails");
      },
    },
    literal: ["fails"],
    inherit: ["times"],
    resolve: ({ locale, operand, options, rejected }) => {
      if (rejected.includes("times")) return undefined;
      const word = String(operand).toLocaleUpperCase(locale);
      const parts = [];
      for (let i = 0; i < (options.times || 1); i++) {
        if (i > 0) parts.push({ type: "literal", value: " " });
        parts.push({ type: "word", value: word });
      }
      const value = parts.map((p) => p.value).join("");
      return {
        type: "x:shout",
        value,
        dir: "ltr",
        options: options.times === undefined ? {} : { times: options.times },
        format: () => {
          if (options.fails === "format") throw new Error("fails");
          return { type: "x:shout", value, parts };
        },
      };
    },
  }`,
};
