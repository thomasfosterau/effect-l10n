<!-- A page under the provider: the locale, a rich message and a plain one. -->
<script lang="ts">
  import { plain, welcome } from "@thomasfosterau/effect-l10n-testing/AdapterRuntime";
  import Message from "../Message.svelte";
  import { l10n } from "./l10n.js";

  const locale = l10n.useLocale();
</script>

<p>
  {$locale}
  <Message message={welcome} params={{ name: "Ana" }}>
    {#snippet b(children)}<strong>{@render children()}</strong>{/snippet}
  </Message>
  <Message message={plain} params={{}} />
</p>
<button type="button" onclick={() => locale.set("de")}>de</button>
