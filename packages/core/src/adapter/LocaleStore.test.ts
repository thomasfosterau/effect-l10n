import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { fake } from "@thomasfosterau/effect-l10n-testing/AdapterRuntime";
import * as LocaleStore from "./LocaleStore";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("LocaleStore", () => {
  it("starts from the runtime's locale, or the one given", () => {
    const { runtime, set } = fake();
    set("de");
    expect(LocaleStore.make(runtime).get()).toBe("de");
    expect(LocaleStore.make(runtime, { initial: "en" }).get()).toBe("en");
  });

  it("calls a subscriber at once and on each change, until it stops", () => {
    const { runtime, calls } = fake();
    const store = LocaleStore.make(runtime);
    const seen: Array<string> = [];
    const stop = store.subscribe((locale) => seen.push(locale));
    store.set("de");
    store.set("de");
    stop();
    store.set("en");
    expect(seen).toEqual(["en", "de"]);
    expect(calls).toEqual([
      { locale: "de", reload: false },
      { locale: "en", reload: false },
    ]);
  });

  it("navigates with the url strategy and a router, and follows the URL", () => {
    const { runtime, calls } = fake({ url: true });
    const navigate = vi.fn<(href: string) => void>();
    const store = LocaleStore.make(runtime, {
      navigate,
      href: () => "https://example.com/about?q=1",
    });
    store.set("de");
    expect(navigate).toHaveBeenCalledWith("/de/about");
    expect(store.get()).toBe("en");
    store.syncUrl("https://example.com/de/about");
    expect(store.get()).toBe("de");
    expect(calls).toEqual([{ locale: "de", reload: false }]);
    store.syncUrl("https://example.com/de/other");
    expect(calls).toHaveLength(1);
  });

  it("sets the locale directly without a router", () => {
    const { runtime } = fake({ url: true });
    const store = LocaleStore.make(runtime);
    store.set("de");
    expect(store.get()).toBe("de");
  });

  it("ignores URLs without the url strategy", () => {
    const { runtime } = fake();
    const store = LocaleStore.make(runtime);
    store.syncUrl("https://example.com/de/");
    expect(store.get()).toBe("en");
  });

  it("does nothing to the runtime on a server", () => {
    const { runtime } = fake();
    const store = LocaleStore.make(runtime, { initial: "de" });
    store.install()();
    expect(runtime.getLocale()).toBe("en");
  });

  it("in a browser, makes the runtime read the store and follows it", () => {
    vi.stubGlobal("window", {});
    const { runtime } = fake();
    const store = LocaleStore.make(runtime, { initial: "de" });
    const stop = store.install();
    expect(runtime.getLocale()).toBe("de");
    runtime.overwriteGetLocale(() => "en");
    runtime.setLocale("de");
    expect(store.get()).toBe("de");
    stop();
    runtime.setLocale("en");
    expect(store.get()).toBe("de");
  });
});
