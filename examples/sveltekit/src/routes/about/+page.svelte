<script lang="ts">
  import * as m from "../../../generated/l10n/web/messages.js";
  import { useLocale } from "../../l10n.ts";

  const locale = useLocale();
</script>

<h1>{m.about({}, { locale: $locale })}</h1>
