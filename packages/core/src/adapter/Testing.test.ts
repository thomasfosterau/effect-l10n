import { describe, expect, it } from "vite-plus/test";
import { fake } from "@thomasfosterau/effect-l10n-testing/AdapterRuntime";
import * as Testing from "./Testing";

describe("withLocale", () => {
  it("runs with the locale and restores the one before, nested or failing", async () => {
    const { runtime } = fake();
    const nested = await Testing.withLocale(runtime, "de", async () => {
      const inner = await Testing.withLocale(runtime, "en", () => runtime.getLocale());
      return [inner, runtime.getLocale()];
    });
    expect(nested).toEqual(["en", "de"]);
    expect(runtime.getLocale()).toBe("en");
    const failed = Testing.withLocale(runtime, "de", () => Promise.reject(new Error("failed")));
    await expect(failed).rejects.toThrow("failed");
    expect(runtime.getLocale()).toBe("en");
  });
});

describe("overwriteLocale", () => {
  it("lets setLocale change the locale, and leaves the runtime's own alone", () => {
    const { runtime, set } = fake();
    const restore = Testing.overwriteLocale(runtime, "de");
    runtime.setLocale("en");
    expect(runtime.getLocale()).toBe("en");
    set("de");
    expect(runtime.getLocale()).toBe("en");
    restore();
    expect(runtime.getLocale()).toBe("de");
  });
});

describe("withoutIsolates", () => {
  it("removes every isolate and nothing else", () => {
    expect(Testing.withoutIsolates("\u2068Ana\u2069, \u2066a\u2069 \u2067b\u2069\u200f")).toBe(
      "Ana, a b\u200f",
    );
  });
});
