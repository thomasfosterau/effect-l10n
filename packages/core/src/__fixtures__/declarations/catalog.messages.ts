// Type-checked with `declaration: true` against this package's own `dist/`:
// every type these exports infer must be nameable through its public subpaths.
import * as Catalog from "@thomasfosterau/effect-l10n/Catalog";
import * as Message from "@thomasfosterau/effect-l10n/Message";
import * as Schema from "effect/Schema";

export const unannotated = Message.make("Hello, {$name}!");

export const annotated = Message.make(
  "{$count :integer} items, {$total :currency currency=EUR}, due {$due :date}",
);

export const selected = Message.make(
  ".input {$count :number} .match $count one {{One item}} * {{{$count} items}}",
);

export const marked = Message.make("{#link}Read more{/link}");

export const declared = Message.make("Hello, {$name}!", {
  params: { name: Schema.String },
});

export const catalog = Catalog.make({
  greeting: unannotated,
  nested: { selected, marked },
});
