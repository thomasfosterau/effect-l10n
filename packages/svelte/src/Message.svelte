<!--
  A message in the current locale, rich text included: each markup name
  renders through the snippet of that name, which gets the element's
  children and the markup's options.

  <Message message={m.visits} params={{ count }}>
    {#snippet b(children)}<strong>{@render children()}</strong>{/snippet}
  </Message>
-->
<script lang="ts" generics="P, M extends string = never">
  import { tree } from "@thomasfosterau/effect-l10n/adapter/Rich";
  import type { Node } from "@thomasfosterau/effect-l10n/adapter/Rich";
  import type { Message } from "@thomasfosterau/effect-l10n/adapter/Runtime";
  import type { Snippet } from "svelte";
  import { current } from "./context.js";

  type Markup = Snippet<[children: Snippet, options: Readonly<Record<string, unknown>>]>;

  let {
    message,
    params,
    locale,
    ...markup
  }: {
    readonly message: Message<P, M, string>;
    readonly params: P;
    readonly locale?: string | undefined;
  } & { readonly [K in NoInfer<M>]: Markup } = $props();

  const store = current<string>();
  const nodes = $derived(tree(message.parts(params, { locale: locale ?? $store })));
  const snippets: Partial<Record<string, Markup>> = $derived(markup);
</script>

{#snippet render(nodes: ReadonlyArray<Node<M>>)}
  {#each nodes as node}
    {#if node.type === "text"}
      {node.value}
    {:else}
      {@const snippet = snippets[node.name]}
      {#snippet children()}{@render render(node.children)}{/snippet}
      {#if snippet === undefined}
        {@render children()}
      {:else}
        {@render snippet(children, node.options)}
      {/if}
    {/if}
  {/each}
{/snippet}

{@render render(nodes)}
