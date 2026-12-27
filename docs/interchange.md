# Interchange

`@thomasfosterau/effect-l10n/interchange` converts messages from other formats. It imports only the MessageFormat 2 engine.

## ICU MessageFormat 1

`MessageFormat1.convert` turns an ICU MessageFormat 1 message, as formatjs, Java and many translation tools write it, into a MessageFormat 2 message:

```ts
import * as MessageFormat1 from "@thomasfosterau/effect-l10n/interchange/MessageFormat1";
import * as Serializer from "@thomasfosterau/effect-l10n/messageformat/Serializer";
import * as Effect from "effect/Effect";

const program = Effect.gen(function* () {
  const { message, warnings } = yield* MessageFormat1.convert(
    "{who} invited {n, plural, offset:1 =1 {nobody} one {# person} other {# people}}",
  );
  return Serializer.serialize(message);
});
// .local $n_offset = {$n :offset subtract=1}
// .match $n_offset
// 0 {{{$who} invited nobody}}
// one {{{$who} invited {$n_offset} person}}
// * {{{$who} invited {$n_offset} people}}
```

The result formats as formatjs formats the original. Plurals and selects can't sit inside a sentence in MessageFormat 2, so every combination of their cases becomes a variant with its whole text; a message with more than 1,000 combinations is an error.

| MessageFormat 1                                                    | MessageFormat 2                                                      |
| ------------------------------------------------------------------ | -------------------------------------------------------------------- |
| `{name}`                                                           | `{$name}`                                                            |
| `{n, plural, …}`, `{n, selectordinal, …}`                          | `:number`, with `select=ordinal`; `:offset` for an `offset:`         |
| `{g, select, …}`                                                   | `:string`                                                            |
| `{n, number}`, `integer`, `percent`                                | `:number`, `:percent`                                                |
| `{n, number, ::currency/EUR .00}` and other skeletons              | `:currency`, `:percent` or `:number`, for digits, grouping, signs    |
| `{d, date, long}`, `{d, time, short}`, skeletons such as `::yMMMd` | `:date`, `:time`                                                     |
| `<b>…</b>`                                                         | `{#b}…{/b}`; text with `{ tags: false }`, for libraries without them |

Anything else is a `MessageFormat1Error`, whose `reason` is `InvalidSyntax` or `UnsupportedFeature` and says where: compact and scientific numbers, `spellout`, `choice`, a style your formatjs setup defines, or a date skeleton whose fields MessageFormat 2 can't name.

Three things can differ. `warnings` says where the first two apply:

- A name can't start with a digit in MessageFormat 2, so `{0}` becomes `{$_0}`.
- The `short` date style shows the year with all its digits.
- A number in a plain `{n}` is formatted for the locale ("1,234"), as ICU does. formatjs writes its digits alone.
