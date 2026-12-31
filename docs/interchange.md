# Interchange

`@thomasfosterau/effect-l10n/interchange` converts messages from other formats, one at a time or a file at a time. It imports only the MessageFormat 2 engine, and reads no files itself.

## Translation tools

`effect-l10n export` writes files for a translation tool, and `import` reads them back. The files are flat JSON, which nearly every tool takes, or [XLIFF 2](#xliff-2), which carries more.

### Flat JSON

Many translation tools take key/value JSON: one flat object per locale, from a message's ID to its text.

```sh
effect-l10n export 'flat/{locale}.json'
# upload flat/, translate, download it again
effect-l10n import 'flat/{locale}.json'
```

```json
{
  "checkout.total": "Summe: {$amount :currency currency=EUR}",
  "greeting": "Hallo, {$name}!"
}
```

The texts are MessageFormat 2, so the tool or its translators must keep what is in braces. Messages marked `doNotTranslate` aren't exported.

Flat files have no room for a translation's state, so `import` works out what happened from the text:

- **The same text** as the project has is left as it is, with its state and hashes. That includes one that is stale: if a translator decided that it still fits, record that with [`review`](cli.md).
- **A new or changed text** is imported as `translated`, or as `--state` says.
- **The source text itself**, which some tools put where there is no translation, is imported as `new`.
- **An empty text** counts as no translation, and nothing is ever deleted.

Each imported translation records the hash of the text it was made from, which `import` reads from the source locale's file. So keep that file with the others: if the source changed in the project after the export, the translation then shows as stale. Without the file, `import` takes the project's source text of today.

### XLIFF 2

[XLIFF 2](https://docs.oasis-open.org/xliff/xliff-core/v2.1/xliff-core-v2.1.html) gives the translator more than flat JSON does: the source beside the translation, your notes, placeholders their tool protects, and a state that comes back. Add its format to the config:

<!-- sample
import * as Config from "@thomasfosterau/effect-l10n/Config";
-->

```ts
import * as Xliff from "@thomasfosterau/effect-l10n-interchange/Xliff";

export default Config.defineConfig({
  sourceLocale: "en",
  locales: ["en", "pl"],
  catalogs: ["src/**/*.messages.ts"],
  exchange: [Xliff.xliff2()],
});
```

Then a path that ends in `.xlf` or `.xliff` is in it:

```sh
effect-l10n export 'xliff/{locale}.xlf'
effect-l10n import 'xliff/{locale}.xlf'
```

There is a file for each locale but the source, with every message to translate. A message with plurals has a segment for each category of the _target_ language, so a Polish translator gets `one`, `few`, `many` and `other` for an English message with two. A note says which numbers each is for:

```xml
<segment id="few">
  <source><ph id="3" dataRef="d1" disp="{$count}"/> items</source>
  <target><ph id="3" dataRef="d1" disp="{$count}"/> pozycje</target>
</segment>
```

`import` takes each translation's state from the file:

- **A new or changed text** gets the state the tool gave it, or `--state` if the tool has no states.
- **The same text** moves on to a later state, such as `reviewed`, but never back.
- **A stale translation** is exported without a state. If it comes back with one, somebody decided that it still fits, and it is current again.
- **A segment left empty** isn't imported, and a message with none filled in keeps what it had.

A [regional variant](authoring.md#regional-variants) holds only what differs, so a note on each of its messages shows the text it has without a translation of its own. A translation that only repeats that isn't imported.

The files are checked with [Okapi](https://okapiframework.org) 1.48 (the filters behind Rainbow, CheckMate and OmegaT's Okapi plugin), and are valid by the XLIFF 2 schemas. A tool must keep a unit's metadata, as XLIFF asks it to: it holds the text that was translated. For another format, implement the core's `Exchange.Format`.

## Moving a project

[`effect-l10n migrate`](cli.md) reads a formatjs, Paraglide or i18next project's files into an effect-l10n project:

```sh
effect-l10n init --locales en,de
effect-l10n migrate --from i18next --context male 'public/locales/{locale}/{namespace}.json'
effect-l10n validate
```

`{locale}` stands for each of the config's locales; a file may write `de_AT` for `de-AT`. `{namespace}` stands for any path, which goes in front of the message IDs, except i18next's default namespace, `translation`. The source locale's messages become one TypeScript catalog, nested by the parts of their IDs, and each translation records the hash of its source, except in regional variants and layers.

What it leaves to you: the calls in the app's code, the messages it reports as not converted, and the sample catalog from `init`, which you can delete. Messages whose ID the project already has aren't imported, and neither are translations of a message the source locale lacks.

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

## Another library's files

`FormatJs.read`, `Paraglide.read` and `I18next.read` take the text of one JSON file and give its messages in MessageFormat 2:

```ts
import * as I18next from "@thomasfosterau/effect-l10n/interchange/I18next";

const program = I18next.read('{ "item_one": "{{count}} item", "item_other": "{{count}} items" }', {
  locale: "en",
});
```

Each of the `entries` has its `key` in the file, its `message`, any `description`, and `warnings` about what it does differently now. `failures` holds the messages that couldn't be converted, each an `ImportError` with a tagged `reason`; the rest of the file is still read. Only a file that isn't a JSON object fails as a whole.

An entry's `id` is its key as a [message ID](authoring.md#catalogs-and-message-ids) (`Import.idOf`): a character an ID can't have becomes `_`, and a part that doesn't start with a letter gets `m_` in front, so `nav.sign-in` is `nav.sign_in` and `steps.0` is `steps.m_0`. When two keys give one ID, the second is a failure.

As with MessageFormat 1, a number in a plain placeholder is now formatted for the locale. A plural without a text for one of the language's categories shows its `other` text, where the library would show the key or another language's text.

### formatjs

A message is a text, or an object with its `defaultMessage` and `description`, as `formatjs extract` writes them. Files compiled with `--ast` aren't read; use the ones they were compiled from. `tags` is as for `MessageFormat1.convert`.

### Paraglide

It reads the inlang message format: placeholders, markup, and messages with `declarations`, `selectors` and `match`. An exact number and a plural of the same input become one selector. When no case is a catch-all, the message gets one that shows its key, as Paraglide does, with a warning.

A case selected by formatted text (a `number` or `datetime` variable) isn't converted, and neither is a placeholder that shows a plural's category.

### i18next

It reads the JSON format of i18next version 21 and later, with the default separators.

- **Plurals:** the forms of a key (`item_one`, `item_other`) become one message that selects on `$count`. `item_zero` is its text for 0. Ordinal forms make a message of their own, whose key ends in `_ordinal`.
- **Contexts:** the file doesn't say whether `friend_male` is `friend` in a context or another message. Name the contexts the app uses, as in `contexts: ["male", "female"]`, to make them one message that selects on `$context`; the others stay in the key.
- **Nesting:** `$t(key)` is replaced with that message's text, if it has only one. `$t` with options, or with a key from another namespace, isn't converted.
- **Formats:** `number`, `currency`, `datetime`, `relativetime` and `list` convert, with the options MessageFormat 2 has. A `dateStyle` of `medium` names the month in every language, with a warning.
- **HTML**, such as `<1>` for the `Trans` component, stays as text.
