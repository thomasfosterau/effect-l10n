import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import { assert, describe, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import * as Schema from "effect/Schema";
import { cardinal, ordinal } from "./cldr";
import { operandsOf, parseCondition, rulesOf, select } from "./plurals";

const Supplemental = (key: string) =>
  Schema.fromJsonString(
    Schema.Struct({
      supplemental: Schema.Struct({
        [key]: Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.String)),
      }),
    }),
  );

const cldrCore = new URL("../../../../node_modules/cldr-core/supplemental/", import.meta.url)
  .pathname;
const cldrCorePackage = new URL("../../../../node_modules/cldr-core/package.json", import.meta.url)
  .pathname;

const CldrCorePackage = Schema.fromJsonString(Schema.Struct({ version: Schema.String }));

/** cldr-core's rules as `cldr.ts` holds them. */
const fromCldr = (file: string, key: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const text = yield* fs.readFileString(`${cldrCore}${file}.json`);
    const decoded = yield* Schema.decodeEffect(Supplemental(key))(text);
    return R.map(decoded.supplemental[key] ?? {}, (rules) =>
      R.filter(
        R.fromEntries(
          Arr.map(R.toEntries(rules), ([name, rule]) => [
            name.replace("pluralRule-count-", ""),
            withoutSamples(rule),
          ]),
        ),
        (rule, category) => category !== "other" && rule !== "",
      ),
    );
  });

const withoutSamples = (rule: string) => (rule.split("@")[0] ?? "").trim();

type Table = R.ReadonlyRecord<string, R.ReadonlyRecord<string, string>>;

const tables: R.ReadonlyRecord<"cardinal" | "ordinal", Table> = { cardinal, ordinal };

const numbers = [
  ...Arr.range(0, 120),
  1000,
  1001,
  10000,
  100000,
  1000000,
  2000000,
  0.5,
  1.5,
  2.25,
  10.1,
  21.3,
  101.75,
];

/** Each number with its digits at 0 to 2 minimum fraction digits, the same in every locale. */
const shown = Arr.map([0, 1, 2], (fraction) => {
  const format = new Intl.NumberFormat("en", {
    minimumFractionDigits: fraction,
    useGrouping: false,
  });
  return {
    fraction,
    numbers: Arr.map(numbers, (n) => ({
      n,
      digits: format.format(n),
      operands: operandsOf(format.format(n)),
    })),
  };
});

describe("CLDR plural rules", () => {
  it.layer(NodeFileSystem.layer)((scoped) => {
    scoped.effect("Node's ICU carries the CLDR that cldr.ts was taken from", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const text = yield* fs.readFileString(cldrCorePackage);
        const { version } = yield* Schema.decodeEffect(CldrCorePackage)(text);
        const node = process.versions.cldr;
        assert.strictEqual(
          node?.split(".")[0],
          version.split(".")[0],
          `Node's ICU carries CLDR ${node ?? "unknown"}, but cldr-core and cldr.ts use ${version}: move cldr-core in pnpm-workspace.yaml, regenerate src/compiler/internal/native/cldr.ts, then run vp test run -u src/Example.test.ts in packages/apple and packages/android`,
        );
      }),
    );

    scoped.effect("are cldr-core's", () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(yield* fromCldr("plurals", "plurals-type-cardinal"), cardinal);
        assert.deepStrictEqual(yield* fromCldr("ordinals", "plurals-type-ordinal"), ordinal);
      }),
    );
  });

  it("all parse", () => {
    const unparsed = Arr.flatMap(R.values(tables), (table) =>
      Arr.flatMap(R.values(table), (rules) =>
        Arr.filter(R.values(rules), (rule) => Option.isNone(parseCondition(rule))),
      ),
    );
    assert.deepStrictEqual(unparsed, []);
  });

  it("select as Intl.PluralRules does, by the digits a number shows", () => {
    const mismatches = Arr.flatMap(["cardinal", "ordinal"] as const, (type) => {
      const locales = Intl.PluralRules.supportedLocalesOf(R.keys(tables[type]));
      return Arr.flatMap(locales, (locale) => {
        const rules = rulesOf(locale, type);
        return Arr.flatMap(shown, ({ fraction, numbers: cases }) => {
          const intl = new Intl.PluralRules(locale, { type, minimumFractionDigits: fraction });
          return Arr.flatMap(cases, ({ n, digits, operands }) => {
            const actual = Option.map(operands, (o) => select(rules, o));
            const expected = intl.select(n);
            return Option.contains(actual, expected)
              ? []
              : [{ type, locale, digits, expected, actual }];
          });
        });
      });
    });
    assert.deepStrictEqual(mismatches, []);
  });

  it("read a locale's rules from its nearest parent", () => {
    assert.deepStrictEqual(rulesOf("en-AU", "ordinal"), rulesOf("en", "ordinal"));
    assert.notDeepEqual(rulesOf("pt-PT", "cardinal"), rulesOf("pt", "cardinal"));
    assert.deepStrictEqual(rulesOf("xx", "cardinal"), []);
  });
});
