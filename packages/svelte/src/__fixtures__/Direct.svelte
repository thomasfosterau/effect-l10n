<!-- Calls that read the runtime's locale, as a message does with no `locale` option. -->
<script lang="ts">
  import { runtime } from "./l10n.js";

  const greeting = () => (runtime.getLocale() === "de" ? "Hallo" : "Hello");
</script>

<h1>{greeting()}</h1>
<a href={runtime.localizeHref?.("/about") ?? "/about"}>{greeting()}</a>
