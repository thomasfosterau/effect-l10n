<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import type { Snippet } from "svelte";
  import { locales } from "../../generated/l10n/web/runtime.js";
  import type { Locale } from "../../generated/l10n/web/runtime.js";
  import { provide } from "../l10n.ts";

  let { data, children }: { data: { locale: Locale }; children: Snippet } = $props();

  // svelte-ignore state_referenced_locally
  const locale = provide({
    initial: data.locale,
    navigate: (href) => goto(href),
    url: () => page.url.href,
  });
</script>

{@render children()}
<nav>
  {#each locales as l (l)}
    <button type="button" disabled={l === $locale} onclick={() => locale.set(l)}>{l}</button>
  {/each}
</nav>
