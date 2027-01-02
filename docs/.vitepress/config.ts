import * as Array from "effect/Array";
import * as String from "effect/String";
import { defineConfig } from "vitepress";
import { modules } from "../internal/api";

const repository = "https://github.com/thomasfosterau/effect-l10n";

const page = (text: string, link: string) => ({ text, link });

/**
 * A link as the site has it: the ADRs' README is their index page, and a link
 * out of docs/, such as `../examples/ios`, is to the repository.
 */
const linkOf = (href: string): string =>
  String.endsWith("adr/README.md")(href)
    ? String.replace("README", "index")(href)
    : String.startsWith("../")(href) && !String.endsWith(".md")(href)
      ? `${repository}/tree/trunk/${String.slice("../".length)(href)}`
      : href;

export default defineConfig({
  title: "effect-l10n",
  description:
    "Internationalisation for TypeScript: messages in Unicode MessageFormat 2, compiled for the web, Apple and Android",
  lang: "en",
  base: "/effect-l10n/",
  cleanUrls: true,
  lastUpdated: true,
  sitemap: { hostname: "https://thomasfosterau.github.io/effect-l10n/" },
  // The template links to a record that a copy of it will replace.
  ignoreDeadLinks: [/NNNN-title/],
  rewrites: { "adr/README.md": "adr/index.md" },
  markdown: {
    // Shiki has no MessageFormat 2 grammar.
    languageAlias: { mf2: "txt" },
    config: (md) => {
      md.core.ruler.push("effect-l10n", (state) => {
        const tokens = Array.flatMap(state.tokens, (block) => block.children ?? []);
        Array.forEach(tokens, (token) => {
          const href = token.attrGet("href");
          if (href !== null) token.attrSet("href", linkOf(href));
          // MessageFormat 2's double braces are Vue's too.
          if (token.type === "code_inline") token.attrSet("v-pre", "");
        });
      });
    },
  },
  // The widest tables need the outline's room.
  transformPageData: ({ relativePath }) =>
    relativePath === "config.md" ? { frontmatter: { aside: false } } : {},
  themeConfig: {
    nav: [
      page("Guide", "/getting-started"),
      page("Config", "/config"),
      page("API", "/api/Message"),
    ],
    sidebar: [
      {
        text: "Start here",
        items: [
          page("Getting started", "/getting-started"),
          page("MessageFormat 2", "/messageformat"),
          page("Authoring", "/authoring"),
          page("Translating", "/translating"),
          page("Moving from another library", "/migrating"),
        ],
      },
      {
        text: "Targets",
        items: [
          page("Web", "/web"),
          page("Apple", "/apple"),
          page("Android", "/android"),
          page("Compose Multiplatform", "/compose"),
          page("Building a target", "/targets"),
        ],
      },
      {
        text: "Tools",
        items: [
          page("CLI", "/cli"),
          page("Vite", "/vite"),
          page("webpack, Rspack, esbuild and Next.js", "/bundlers"),
          page("Svelte and SvelteKit", "/adapters"),
          page("Editors", "/editor"),
          page("The compiler", "/compiler"),
          page("Interchange", "/interchange"),
        ],
      },
      {
        text: "Reference",
        items: [page("Config", "/config"), page("Diagnostics", "/diagnostics")],
      },
      {
        text: "Authoring API",
        collapsed: true,
        items: modules.map((name) => page(name, `/api/${name}`)),
      },
      {
        text: "Project",
        collapsed: true,
        items: [
          page("Contributing", "/CONTRIBUTING"),
          page("Publishing", "/PUBLISHING"),
          page("Design decisions", "/adr/"),
        ],
      },
    ],
    search: { provider: "local" },
    socialLinks: [{ icon: "github", link: repository }],
    editLink: { pattern: `${repository}/edit/trunk/docs/:path` },
    outline: { level: [2, 3] },
  },
});
