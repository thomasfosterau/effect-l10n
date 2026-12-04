<script lang="ts">
  import Message from "@thomasfosterau/effect-l10n-svelte/Message.svelte";
  import * as m from "../../generated/l10n/web/messages.js";
  import { localizeHref } from "../../generated/l10n/web/runtime.js";
  import { useLocale } from "../l10n.ts";

  const locale = useLocale();
</script>

<main>
  <h1>{m.title({ name: "Ana" }, { locale: $locale })}</h1>
  <p>
    <Message message={m.visits} params={{ count: 3 }}>
      {#snippet b(children)}<strong>{@render children()}</strong>{/snippet}
    </Message>
  </p>
  <a href={localizeHref("/about", { locale: $locale })}>{m.about({}, { locale: $locale })}</a>
</main>
