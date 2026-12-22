import type { ResolveOptions } from "@sveltejs/kit/hooks";
import { fake, server } from "@thomasfosterau/effect-l10n-testing/AdapterRuntime";
import { describe, expect, it } from "vite-plus/test";
import * as SvelteKit from "./SvelteKit";

const event = (url: string) => ({ request: new Request(url) });

describe("handle", () => {
  it("renders with the request's locale and direction in the page's lang and dir", async () => {
    const render = (url: string, html: string, directions?: { readonly de: "rtl" }) =>
      SvelteKit.handle(server(directions === undefined ? {} : { directions }))({
        event: event(url),
        resolve: async (_, options?: ResolveOptions) =>
          new Response(
            await options?.transformPageChunk?.({
              html,
              done: true,
            }),
          ),
      });
    const page = `<html lang="${SvelteKit.lang}" dir="${SvelteKit.dir}">`;
    const ltr = await render("https://example.com/about", page);
    expect(await ltr.text()).toBe('<html lang="en" dir="ltr">');
    const rtl = await render("https://example.com/de/about", page, { de: "rtl" });
    expect(await rtl.text()).toBe('<html lang="de" dir="rtl">');
  });

  it("leaves HTML without the placeholders unchanged", async () => {
    const response = await SvelteKit.handle(server())({
      event: event("https://example.com/de/about"),
      resolve: async (_, options?: ResolveOptions) =>
        new Response(
          await options?.transformPageChunk?.({
            html: "<html>",
            done: true,
          }),
        ),
    });
    expect(await response.text()).toBe("<html>");
  });

  it("sends the middleware's redirect", async () => {
    const response = await SvelteKit.handle(server())({
      event: event("https://example.com/en/about"),
      resolve: async () => new Response("rendered"),
    });
    expect(response.status).toBe(307);
  });
});

describe("reroute", () => {
  it("maps a localised path to its canonical route", () => {
    const url = new URL("https://example.com/de/about");
    expect(SvelteKit.reroute(fake({ url: true }).runtime)({ url, fetch })).toBe("/about");
    expect(SvelteKit.reroute(fake().runtime)({ url, fetch })).toBe("/de/about");
  });
});
