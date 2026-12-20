import { afterEach, assert, describe, it, vi } from "@effect/vitest";
import { categories, rules } from "./pluralRules";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("pluralRules", () => {
  it("caches rules by locale and options", () => {
    const Constructor = vi.spyOn(Intl, "PluralRules");
    const options = { type: "ordinal", minimumFractionDigits: 2 } as const;
    const first = rules("fr-CA-u-ca-gregory", options);
    const second = rules("fr-CA-u-ca-gregory", { ...options });
    assert.strictEqual(first, second);
    assert.strictEqual(Constructor.mock.calls.length, 1);
    rules("fr-CA-u-ca-gregory", { ...options, minimumFractionDigits: 1 });
    assert.strictEqual(Constructor.mock.calls.length, 2);
  });

  it("caches resolved categories", () => {
    const Constructor = vi.spyOn(Intl, "PluralRules");
    const first = categories("en-NZ-u-ca-gregory", "cardinal");
    const second = categories("en-NZ-u-ca-gregory", "cardinal");
    assert.strictEqual(first, second);
    assert.deepStrictEqual(first, ["one", "other"]);
    assert.strictEqual(Constructor.mock.calls.length, 1);
  });

  it("does not cache failed constructions", () => {
    const Constructor = vi.spyOn(Intl, "PluralRules");
    assert.throws(() => rules("invalid_locale", { type: "cardinal" }), RangeError);
    assert.throws(() => rules("invalid_locale", { type: "cardinal" }), RangeError);
    assert.strictEqual(Constructor.mock.calls.length, 2);
  });
});
