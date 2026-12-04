import type { ResolveOptions } from "@sveltejs/kit/hooks";
import { fake, server } from "@thomasfosterau/effect-l10n-testing/AdapterRuntime";
import { describe, expect, it } from "vite-plus/test";
import * as SvelteKit from "./SvelteKit";

const event = (url: string) => ({ request: new Request(url) });

describe("handle", () => {
  it("renders with the request's locale in the page's lang", async () => {
    const response = await SvelteKit.handle(server)({
      event: event("https://example.com/de/about"),
      resolve: async (_, options?: ResolveOptions) =>
        new Response(
          await options?.transformPageChunk?.({
            html: `<html lang="${SvelteKit.lang}">`,
            done: true,
          }),
        ),
    });
    expect(await response.text()).toBe('<html lang="de">');
  });

  it("sends the middleware's redirect", async () => {
    const response = await SvelteKit.handle(server)({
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
