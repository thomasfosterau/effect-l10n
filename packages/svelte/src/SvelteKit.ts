/**
 * SvelteKit wiring: a `handle` hook that renders each request in its
 * locale through the generated middleware, and a `reroute` hook that maps
 * localised paths to the app's canonical routes.
 *
 * @since 0.0.0
 */
import type { Reroute, ResolveOptions } from "@sveltejs/kit/hooks";
import type {
  MiddlewareOptions,
  Runtime,
  Server,
} from "@thomasfosterau/effect-l10n/adapter/Runtime";

/**
 * The placeholder `handle` replaces with the locale in `app.html`: `<html lang="%effect-l10n.lang%">`.
 *
 * @since 0.0.0
 * @category constants
 */
export const lang = "%effect-l10n.lang%";

/**
 * The placeholder `handle` replaces with the page's text direction in `app.html`: `<html dir="%effect-l10n.dir%">`.
 *
 * @since 0.0.0
 * @category constants
 */
export const dir = "%effect-l10n.dir%";

/**
 * The server hook (`hooks.server.ts`): resolves the request's locale (or
 * redirects to the URL in it) and renders with it current, so `getLocale()`
 * and every message in a server `load` or a component read it. `timeZone`
 * sets the zone the request's dates and times are in.
 *
 * @example
 * ```ts
 * export const handle: Handle = SvelteKit.handle(server);
 * ```
 *
 * @since 0.0.0
 * @category hooks
 */
export const handle =
  <L extends string>(server: Server<L>, options?: MiddlewareOptions) =>
  <E extends { readonly request: Request }>({
    event,
    resolve,
  }: {
    readonly event: E;
    readonly resolve: (event: E, opts?: ResolveOptions) => Response | Promise<Response>;
  }): Promise<Response> =>
    server.middleware(
      event.request,
      ({ locale, dir: direction }) =>
        resolve(event, {
          transformPageChunk: ({ html }) => html.replace(lang, locale).replace(dir, direction),
        }),
      options,
    );

/**
 * The universal hook (`hooks.ts`): with the `url` strategy, a localised
 * path (`/de/ueber-uns`) renders its canonical route (`/about`).
 *
 * @since 0.0.0
 * @category hooks
 */
export const reroute =
  <L extends string>(
    runtime: Pick<Runtime<L>, never> & { readonly deLocalizeUrl?: (url: string) => URL },
  ): Reroute =>
  ({ url }) =>
    runtime.deLocalizeUrl === undefined ? url.pathname : runtime.deLocalizeUrl(url.href).pathname;
