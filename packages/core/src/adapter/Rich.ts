/**
 * Rich text as a tree: `.parts()` is flat, with markup as open and close
 * parts; a framework renders elements, so the adapters nest it first.
 *
 * @since 0.1.0
 */
import type { Part } from "./Runtime";

/**
 * A node of rich text: text, or a markup element with its children
 * (none for standalone markup).
 *
 * @since 0.1.0
 * @category models
 */
export type Node<M extends string = string> =
  | { readonly type: "text"; readonly value: string }
  | {
      readonly type: "markup";
      readonly name: M;
      readonly options: Readonly<Record<string, unknown>>;
      readonly children: ReadonlyArray<Node<M>>;
    };

interface Open<M extends string> {
  readonly name: M;
  readonly options: Readonly<Record<string, unknown>>;
  readonly children: Array<Node<M>>;
}

const text = (part: Exclude<Part, { readonly type: "markup" }>): string =>
  part.type === "fallback" ? `{${part.source}}` : part.value;

const append = <M extends string>(children: Array<Node<M>>, value: string): void => {
  const last = children.at(-1);
  if (last?.type === "text")
    children[children.length - 1] = { type: "text", value: last.value + value };
  else if (value !== "") children.push({ type: "text", value });
};

/**
 * Nests a message's parts. A close part ends the innermost open element of
 * its name, and the elements opened inside it; one that matches no open
 * element is dropped, and elements left open end with the message. A
 * fallback becomes its source in braces, as the string form shows it; bidi
 * isolates stay text.
 *
 * @since 0.1.0
 * @category constructors
 */
export const tree = <M extends string>(parts: ReadonlyArray<Part<M>>): ReadonlyArray<Node<M>> => {
  const root: Array<Node<M>> = [];
  const stack: Array<Open<M>> = [];
  const children = () => stack.at(-1)?.children ?? root;
  const close = (): void => {
    const open = stack.pop();
    if (open !== undefined) children().push({ type: "markup", ...open });
  };
  const markup = (part: Extract<Part<M>, { readonly type: "markup" }>): void => {
    const { name, options } = part;
    if (part.kind === "open") stack.push({ name, options, children: [] });
    else if (part.kind === "standalone")
      children().push({ type: "markup", name, options, children: [] });
    else {
      let at = stack.length - 1;
      while (at >= 0 && stack[at]?.name !== name) at--;
      if (at >= 0) while (stack.length > at) close();
    }
  };
  for (const part of parts) {
    if (part.type === "markup") markup(part);
    else append(children(), text(part));
  }
  while (stack.length > 0) close();
  return root;
};

/**
 * Renders a tree with one function for text and one per markup name, the
 * shape every adapter's `<Message>` fills in with its framework's nodes.
 *
 * @since 0.1.0
 * @category rendering
 */
export const render = <M extends string, A>(
  nodes: ReadonlyArray<Node<M>>,
  renderers: {
    readonly text: (value: string) => A;
    readonly markup: (
      node: Extract<Node<M>, { readonly type: "markup" }>,
      children: ReadonlyArray<A>,
    ) => A;
  },
): ReadonlyArray<A> =>
  nodes.map((node) =>
    node.type === "text"
      ? renderers.text(node.value)
      : renderers.markup(node, render(node.children, renderers)),
  );
