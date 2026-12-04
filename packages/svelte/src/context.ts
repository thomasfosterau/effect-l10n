// The context key the provider sets and `<Message>` reads.
import type { LocaleStore } from "@thomasfosterau/effect-l10n/adapter/LocaleStore";
import { getContext } from "svelte";

export const key: unique symbol = Symbol("effect-l10n");

export const current = <L extends string>(): LocaleStore<L> => {
  const store = getContext<LocaleStore<L> | undefined>(key);
  if (store === undefined)
    throw new Error("effect-l10n: call provide() in a parent component first");
  return store;
};
