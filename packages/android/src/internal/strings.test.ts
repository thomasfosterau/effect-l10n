import { assert, describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { awkwardText } from "../__fixtures__/example";
import { readText } from "../__fixtures__/simulator";
import { escapeResource } from "./strings";
import { resourceName, namesOfKeys } from "./names";

describe("escapeResource", () => {
  it("writes Android's escapes", () => {
    const cases = {
      "it's": "it\\'s",
      '"a"': '\\"a\\"',
      "a\\b": "a\\\\b",
      "@a@": "\\@a@",
      "?a?": "\\?a?",
      "a\n\tb": "a\\n\\tb",
      " a  b ": "\\u0020a \\u0020b\\u0020",
      "a\u00A0b\u2068": "a\\u00A0b\\u2068",
      "<a> & b": "&lt;a&gt; &amp; b",
      "]]>": "]]\\u003E",
      "👨‍👩‍👧": "👨‍👩‍👧",
    };
    assert.deepStrictEqual(
      Record.map(cases, (_, text) => escapeResource(text)),
      cases,
    );
  });

  // The example's tests read text like this back through aapt2 itself.
  it.prop("reads back as itself", [Schema.String], ([text]) => {
    assert.strictEqual(readText(escapeResource(text)), text);
  });

  it("reads back awkward text as itself", () => {
    const texts = Array.makeBy(5000, awkwardText);
    assert.deepStrictEqual(
      Array.filter(texts, (text) => readText(escapeResource(text)) !== text),
      [],
    );
  });
});

describe("resource names", () => {
  it("are Java identifiers", () => {
    assert.strictEqual(resourceName("basket.items-left"), "basket_items_left");
    assert.strictEqual(resourceName("default"), "default_");
    assert.strictEqual(resourceName("1st"), "_1st");
    assert.strictEqual(resourceName("挨拶"), "挨拶");
  });

  it("say which decisions lead to each resource, and stay distinct", () => {
    assert.deepStrictEqual(
      namesOfKeys("a.b", "", [
        "a.b",
        "a.b#g=f/n:few",
        "a.b#g=*/n=*",
        "a.b#n=-1",
        "a.b#n=1.5",
        "a.b#n=1/5",
      ]),
      {
        "a.b": "a_b",
        "a.b#g=f/n:few": "a_b__g_f_n_few",
        "a.b#g=*/n=*": "a_b__g_else_n_else",
        "a.b#n=-1": "a_b__n_minus_1",
        "a.b#n=1.5": "a_b__n_1_5",
        "a.b#n=1/5": "a_b__n_1_5_2",
      },
    );
  });
});
