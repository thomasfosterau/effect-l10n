import { assert, describe, it } from "vite-plus/test";
import { unusedMessages } from "./usage";

const unused = (code: string, ...accessors: ReadonlyArray<string>) =>
  unusedMessages([code], [accessors], (names) => names).length === 1;

describe("unusedMessages", () => {
  it("finds a name only where it stands alone", () => {
    assert.isFalse(unused("m.checkout_total({ amount })", "checkout_total"));
    assert.isFalse(unused('m["checkout_total"]()', "checkout_total"));
    assert.isTrue(unused("m.checkout_totalPrice(); m.my_checkout_total()", "checkout_total"));
    assert.isTrue(unused("$checkout_total; écheckout_total", "checkout_total"));
  });

  it("allows space around a dot, but nothing else", () => {
    assert.isFalse(unused("L10n\n  .Basket\n  .items(count: 2)", "Basket.items"));
    assert.isTrue(unused("Basket(items: items)", "Basket.items"));
    assert.isTrue(unused("L10n.Basket.itemsLeft()", "Basket.items"));
  });

  it("needs the punctuation an accessor starts or ends with", () => {
    assert.isFalse(unused("Text(L10n.greeting)", ".greeting"));
    assert.isTrue(unused("let greeting = 1", ".greeting"));
    assert.isFalse(unused('String(localized: "basket.items")', '"basket.items"'));
    assert.isTrue(unused("// basket.items", '"basket.items"'));
  });

  it("takes any one of a message's names, in any file", () => {
    assert.deepStrictEqual(
      unusedMessages(
        ["one();", "Two.three()"],
        [["one", "x"], ["y", "Two.three"], ["z"]],
        (normals) => normals,
      ),
      [["z"]],
    );
  });

  it("leaves out a message that has no names", () => {
    assert.isFalse(unused(""));
  });
});
