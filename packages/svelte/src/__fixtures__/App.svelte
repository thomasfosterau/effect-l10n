<!-- The root: it provides the store the page reads. -->
<script lang="ts">
  import { l10n } from "./l10n.js";
  import Page from "./Page.svelte";

  let { initial, navigate, url }: { initial?: "en" | "de"; navigate?: (href: string) => void; url?: () => string } = $props();

  // svelte-ignore state_referenced_locally
  l10n.provide({ initial, navigate, url });
</script>

<Page />
