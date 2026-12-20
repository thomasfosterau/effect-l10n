import { afterEach, assert, describe, it, vi } from "@effect/vitest";
import { bestFit } from "./negotiation";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("bestFit", () => {
  it("returns an exact case-insensitive match without constructing locales", () => {
    const Constructor = vi.spyOn(Intl, "Locale");
    assert.strictEqual(bestFit(["EN-gb"], ["en-GB", "fr-FR"]), "en-GB");
    assert.strictEqual(Constructor.mock.calls.length, 0);
  });

  it("caches available locale parts but not requested locale parts", () => {
    const Constructor = vi.spyOn(Intl, "Locale");
    const available = ["en-NZ-u-ca-gregory", "en-AU-u-ca-gregory"] as const;
    assert.strictEqual(bestFit(["en-GB"], available), available[0]);
    assert.strictEqual(Constructor.mock.calls.length, 3);
    Constructor.mockClear();
    assert.strictEqual(bestFit(["en-CA"], available), available[0]);
    assert.strictEqual(Constructor.mock.calls.length, 1);
  });

  it("preserves same-script truncated matches", () => {
    assert.strictEqual(bestFit(["de-CH-u-ca-gregory"], ["de", "de-CH"]), "de-CH");
  });

  it("does not truncate to a different script", () => {
    assert.strictEqual(bestFit(["zh-TW"], ["zh", "zh-Hant"]), "zh-Hant");
    assert.strictEqual(bestFit(["sr-Latn"], ["sr", "sr-Latn-RS"]), "sr-Latn-RS");
  });
});
