// @vitest-environment happy-dom
import { flushSync, mount, unmount } from "svelte";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import App from "./__fixtures__/App.svelte";
import { reset } from "./__fixtures__/l10n";

const text = () => document.querySelector("p")?.textContent ?? "";

/** What `Direct.svelte` renders from calls that read the runtime's locale. */
const direct = () => [
  document.querySelector("h1")?.textContent,
  document.querySelector("a")?.textContent,
  document.querySelector("a")?.getAttribute("href"),
];

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("lang");
  document.documentElement.removeAttribute("dir");
});

describe("SvelteL10n", () => {
  it("re-renders on setLocale, from the store or the runtime", () => {
    const { runtime, calls } = reset();
    const app = mount(App, { target: document.body, props: {} });
    flushSync();
    expect(text()).toBe("en Hello Ana Bye");
    document.querySelector("button")?.click();
    flushSync();
    expect(text()).toBe("de Hallo Ana Tschüss");
    expect(document.querySelector("strong")?.textContent).toBe("Ana");
    expect(calls).toEqual([{ locale: "de", reload: false }]);
    expect(runtime.getLocale()).toBe("de");
    runtime.setLocale("en", { reload: false });
    flushSync();
    expect(text()).toBe("en Hello Ana Bye");
    void unmount(app);
  });

  it("keeps the document's lang and dir in step with the locale until unmount", () => {
    const { runtime } = reset({ directions: { de: "rtl" } });
    const app = mount(App, { target: document.body, props: {} });
    flushSync();
    expect(document.documentElement.lang).toBe("en");
    expect(document.documentElement.dir).toBe("ltr");
    document.querySelector("button")?.click();
    flushSync();
    expect(document.documentElement.lang).toBe("de");
    expect(document.documentElement.dir).toBe("rtl");
    runtime.setLocale("en", { reload: false });
    flushSync();
    expect(document.documentElement.lang).toBe("en");
    expect(document.documentElement.dir).toBe("ltr");
    void unmount(app);
    runtime.setLocale("de", { reload: false });
    flushSync();
    expect(document.documentElement.lang).toBe("en");
    expect(document.documentElement.dir).toBe("ltr");
  });

  it("leaves the document alone with document: false", () => {
    reset({ directions: { de: "rtl" } });
    const app = mount(App, { target: document.body, props: { document: false } });
    flushSync();
    document.querySelector("button")?.click();
    flushSync();
    expect(document.documentElement.lang).toBe("");
    expect(document.documentElement.dir).toBe("");
    void unmount(app);
  });

  it("re-renders calls that read the runtime's locale", () => {
    const { runtime } = reset({ url: true });
    const app = mount(App, { target: document.body, props: {} });
    flushSync();
    expect(direct()).toEqual(["Hello", "Hello", "/about"]);
    document.querySelector("button")?.click();
    flushSync();
    expect(direct()).toEqual(["Hallo", "Hallo", "/de/about"]);
    runtime.setLocale("en", { reload: false });
    flushSync();
    expect(direct()).toEqual(["Hello", "Hello", "/about"]);
    void unmount(app);
  });

  it("renders those calls in the initial locale from the first render", () => {
    reset();
    const app = mount(App, { target: document.body, props: { initial: "de" } });
    expect(document.querySelector("h1")?.textContent).toBe("Hallo");
    void unmount(app);
  });

  it("keeps a locale set while the URL stays the same", () => {
    reset({ url: true });
    const app = mount(App, { target: document.body, props: { url: () => "/about" } });
    flushSync();
    document.querySelector("button")?.click();
    flushSync();
    expect(document.querySelector("h1")?.textContent).toBe("Hallo");
    void unmount(app);
  });

  it("navigates with the url strategy, and follows the router's URL", () => {
    reset({ url: true });
    const navigate = vi.fn<(href: string) => void>();
    const app = mount(App, { target: document.body, props: { navigate, url: () => "/de/about" } });
    flushSync();
    expect(text()).toMatch(/^de /);
    void unmount(app);
    const again = mount(App, { target: document.body, props: { navigate, url: () => "/about" } });
    flushSync();
    document.querySelector("button")?.click();
    expect(navigate).toHaveBeenCalledWith("/de/");
    void unmount(again);
  });
});
