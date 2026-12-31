# Translating

How messages get from the source language to every other: what a translator is told, who or what does the translating, how changes are followed, and what stops a build. [Authoring](authoring.md#translations) has the file format and the rules in full.

## Tell the translator what they can't see

A translator sees a line of text, not the screen it is on. Say in the message what would change the translation:

```ts
import * as Message from "@thomasfosterau/effect-l10n/Message";

export const open = Message.make("Open", {
  description: "Button that opens the selected file",
  context: "A verb, on the toolbar",
  maxLength: 12,
});
```

`description` and `context` go with the message everywhere: to a model, into the String Catalog and `strings.xml`, and into the doc comments of the generated code. A translation longer than `maxLength` is a warning. Mark a brand name `doNotTranslate`, and nobody is asked for it.

## Choose who translates

You can mix these, even in one locale.

| Way                                                                            | Suits                                                       |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| Edit [`translations/<locale>.json`](authoring.md#in-json)                      | A developer or translator who works in the repository       |
| Write a [TypeScript module](authoring.md#in-typescript)                        | Developers who want the type checker to check every message |
| [Export and import](interchange.md#translation-tools) XLIFF or flat JSON files | Translators who use a translation tool                      |
| Have a [model draft them](authoring.md#machine-translation)                    | A first version, which a person then reviews                |

A round trip through a translation tool is two commands:

```sh
effect-l10n export 'flat/{locale}.json'
# upload flat/, translate, download it again
effect-l10n import 'flat/{locale}.json'
```

For a tool that reads XLIFF 2, [export that instead](interchange.md#xliff-2): it takes your notes along, has a place for each of the language's plural forms, and brings back each translation's state.

And with a `translator` in the config, so is a drafted one:

```sh
effect-l10n translate
effect-l10n review --locale de --by "Your name"
```

## See where each language is

```sh
effect-l10n status
```

It counts what each locale shows: current translations, drafts nobody has reviewed, stale ones and missing ones. `--threshold 95` fails when a locale is less complete than that.

Every translation has a state:

| State        | Meaning                                           |
| ------------ | ------------------------------------------------- |
| `new`        | A draft that nobody has checked                   |
| `translated` | A person, or their tool, says it is a translation |
| `reviewed`   | A person has checked it                           |
| `final`      | It is done                                        |
| `stale`      | Its source changed after it was translated        |

## When the source changes

Each translation records the text it was made from. Change the English, and its translations become [`stale-translation`](diagnostics.md#project-diagnostics) warnings until someone updates them, or runs `review` to say that they still fit. The app keeps showing the old translation in the meantime.

Rewriting a message without changing it, such as its spacing or quoting, makes nothing stale. A renamed message is a new message, unless you give it its old `id`:

<!-- sample
import * as Message from "@thomasfosterau/effect-l10n/Message";
-->

```ts
export const openFile = Message.make("Open", { id: "open" });
```

`effect-l10n sync --prune` deletes the translations of messages that are gone.

## Decide what stops a release

Run `effect-l10n validate` in CI. By default:

- **A mistake is an error**: a variable the source doesn't have, or a message that doesn't parse.
- **A missing translation is an error**, because the reader would see another language.
- **A stale translation is a warning**, and so is a plural form that is missing.
- **An unreviewed draft is allowed**, unless the message or the project sets [`requiresReview`](authoring.md#requiring-review). Set it for legal and safety text.

[`severities`](diagnostics.md) changes any of these.

Before there are any translations, build with [pseudo-locales](authoring.md#pseudo-locales) to find text that isn't translatable and layouts that are too tight.
