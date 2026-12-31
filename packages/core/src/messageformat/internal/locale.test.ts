import { afterEach, assert, describe, it, vi } from "@effect/vitest";
import * as Array from "effect/Array";
import { localeDirection } from "./locale";

afterEach(() => {
  vi.restoreAllMocks();
});

const tag = (index: number) => `locale-cache-test-${index}`;

describe("localeDirection", () => {
  it("caches directions by locale tag", () => {
    const Constructor = vi.spyOn(Intl, "Locale");
    const first = localeDirection("de-CH-u-ca-gregory-nu-latn");
    const second = localeDirection("de-CH-u-ca-gregory-nu-latn");
    assert.strictEqual(first, "ltr");
    assert.strictEqual(second, first);
    assert.strictEqual(Constructor.mock.calls.length, 1);
  });

  it("evicts old entries to keep the cache bounded", () => {
    const Constructor = vi.spyOn(Intl, "Locale");
    Array.forEach(Array.range(0, 300), (index) => localeDirection(tag(index)));
    const constructed = Constructor.mock.calls.length;
    localeDirection(tag(300));
    assert.strictEqual(Constructor.mock.calls.length, constructed);
    localeDirection(tag(0));
    assert.strictEqual(Constructor.mock.calls.length, constructed + 1);
  });
});
