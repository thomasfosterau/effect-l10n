import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { fake } from "@thomasfosterau/effect-l10n-testing/AdapterRuntime";
import * as LocaleStore from "./LocaleStore";

afterEach(() => {
  vi.unstubAllGlobals();
});

interface Load {
  readonly resolve: () => void;
  readonly reject: (cause: string) => void;
}

/** A `loadLocale` whose loads the test settles. */
const loader = () => {
  const pending: Array<Load> = [];
  const loadLocale = () =>
    new Promise<void>((resolve, reject) => {
      pending.push({ resolve, reject });
    });
  return { pending, loadLocale };
};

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

  describe("with a runtime that loads locales", () => {
    it("keeps the locale until the next one has loaded", async () => {
      const { pending, loadLocale } = loader();
      const { runtime, calls } = fake({ loadLocale });
      const store = LocaleStore.make(runtime);
      const loading: Array<string | undefined> = [];
      store.loading.subscribe((locale) => loading.push(locale));
      store.set("de");
      store.set("de");
      expect(store.get()).toBe("en");
      expect(calls).toEqual([]);
      expect(pending).toHaveLength(1);
      pending[0]?.resolve();
      await vi.waitFor(() => expect(store.get()).toBe("de"));
      expect(calls).toEqual([{ locale: "de", reload: false }]);
      expect(loading).toEqual([undefined, "de", undefined]);
    });

    it("waits for a locale the URL names", async () => {
      const { pending, loadLocale } = loader();
      const { runtime } = fake({ url: true, loadLocale });
      const store = LocaleStore.make(runtime);
      store.syncUrl("/de/about");
      expect(store.get()).toBe("en");
      pending[0]?.resolve();
      await vi.waitFor(() => expect(store.get()).toBe("de"));
    });

    it("abandons a change when the current locale is set again", async () => {
      const { pending, loadLocale } = loader();
      const { runtime, calls } = fake({ loadLocale });
      const store = LocaleStore.make(runtime);
      store.set("de");
      store.set("en");
      expect(store.loading.get()).toBe(undefined);
      pending[0]?.resolve();
      await new Promise((done) => setTimeout(done));
      expect(store.get()).toBe("en");
      expect(calls).toEqual([]);
    });

    it("reports a failed load and keeps the locale, so it can be tried again", async () => {
      const { pending, loadLocale } = loader();
      const { runtime } = fake({ loadLocale });
      const onLoadError = vi.fn<(failure: LocaleStore.LoadFailure<string>) => void>();
      const store = LocaleStore.make(runtime, { onLoadError });
      store.set("de");
      pending[0]?.reject("offline");
      await vi.waitFor(() =>
        expect(onLoadError).toHaveBeenCalledWith({ cause: "offline", locale: "de" }),
      );
      expect(store.get()).toBe("en");
      expect(store.loading.get()).toBe(undefined);
      store.set("de");
      pending[1]?.resolve();
      await vi.waitFor(() => expect(store.get()).toBe("de"));
    });

    it("loads before following the runtime's own setLocale", async () => {
      vi.stubGlobal("window", {});
      const { pending, loadLocale } = loader();
      const { runtime } = fake({ loadLocale });
      const store = LocaleStore.make(runtime);
      store.install();
      runtime.setLocale("de");
      expect(runtime.getLocale()).toBe("en");
      pending[0]?.resolve();
      await vi.waitFor(() => expect(runtime.getLocale()).toBe("de"));
      expect(pending).toHaveLength(1);
    });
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
