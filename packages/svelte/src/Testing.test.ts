// @vitest-environment happy-dom
import { type Component, flushSync, mount, unmount } from "svelte";
import { afterEach, describe, expect, expectTypeOf, it } from "vite-plus/test";
import Direct from "./__fixtures__/Direct.svelte";
import { reset } from "./__fixtures__/l10n";
import Page from "./__fixtures__/Page.svelte";
import { inLocale } from "./Testing";

afterEach(() => {
  document.body.innerHTML = "";
});

const text = (selector: string) => document.querySelector(selector)?.textContent;

describe("inLocale", () => {
  it("renders a component in its locale, and restores the runtime's on unmount", () => {
    const { runtime } = reset({ url: true });
    const app = mount(inLocale(runtime, "de", Direct), { target: document.body });
    expect(text("h1")).toBe("Hallo");
    void unmount(app);
    expect(runtime.getLocale()).toBe("en");
    const next = mount(inLocale(runtime, "en", Direct), { target: document.body });
    expect(text("h1")).toBe("Hello");
    void unmount(next);
  });

  it("follows a change from the store or the runtime without persisting it", () => {
    const { runtime } = reset();
    const app = mount(inLocale(runtime, "en", Page), { target: document.body });
    document.querySelector("button")?.click();
    flushSync();
    expect(text("p")).toBe("de Hallo Ana Tschüss");
    runtime.setLocale("en");
    flushSync();
    expect(text("p")).toBe("en Hello Ana Bye");
    runtime.setLocale("de");
    void unmount(app);
    // The runtime's own locale, which neither change reached.
    expect(runtime.getLocale()).toBe("en");
  });
});

interface GreetingProps {
  readonly name: string;
}

describe("inLocale's type", () => {
  it("is the component's own, with props declared as an interface", () => {
    expectTypeOf(inLocale<"en" | "de", GreetingProps>).returns.toEqualTypeOf<
      Component<GreetingProps>
    >();
  });
});
