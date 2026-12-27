// @vitest-environment happy-dom
import { withoutIsolates } from "@thomasfosterau/effect-l10n/adapter/Testing";
import { inLocale } from "@thomasfosterau/effect-l10n-svelte/Testing";
import { mount, unmount } from "svelte";
import { afterEach, describe, expect, it } from "vite-plus/test";
import * as runtime from "./generated/l10n/web/runtime.js";
import Page from "./src/routes/+page.svelte";

afterEach(() => {
  document.body.innerHTML = "";
});

/** What the page shows in a locale. */
const rendered = (locale: runtime.Locale) => {
  const app = mount(inLocale(runtime, locale, Page), { target: document.body });
  const text = (selector: string) =>
    withoutIsolates(document.querySelector(selector)?.textContent ?? "");
  const shown = [text("h1"), text("p").trim(), document.querySelector("a")?.getAttribute("href")];
  void unmount(app);
  return shown;
};

describe("the page", () => {
  it("renders in German", () => {
    expect(rendered("de")).toEqual(["Willkommen, Ana", "3 Besuche", "/de/ueber-uns"]);
    expect(document.cookie).toBe("");
  });

  it("renders in English, whatever the test before used", () => {
    expect(rendered("en")).toEqual(["Welcome, Ana", "3 visits", "/about"]);
  });
});
