"use client";

import { useState } from "react";
import * as m from "../../generated/l10n/web/messages.js";
import type { Locale } from "../../generated/l10n/web/runtime.js";

export function Visits(props: { readonly locale: Locale }) {
  const [count, setCount] = useState(3);
  return (
    <button type="button" onClick={() => setCount(count + 1)}>
      {m.visits({ count }, { locale: props.locale })}
    </button>
  );
}
