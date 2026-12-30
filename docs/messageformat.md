# A MessageFormat 2 primer

Messages and translations are written in [Unicode MessageFormat 2](https://messageformat.unicode.org), a standard syntax for text with variables, formatting, plurals and markup. This page has what most messages need.

## Text and variables

Most messages are plain text. Braces hold a variable, whose name starts with `$`:

```mf2
Hello, {$name}!
```

To write a brace or a backslash itself, put a backslash in front: `\{`, `\}`, `\\`.

## Formatting a value

A function after the variable says how to show it. Options follow it:

```mf2
You paid {$amount :currency currency=EUR} on {$when :date length=long}.
```

With `amount` 12.5 and a date in January, that is "You paid €12.50 on January 2, 2026." in English and, translated, "12,50 €" and "2. Januar 2026" in German. The locale decides the separators, the order and the names, so never build them in the text.

| Function                           | Shows                                                                       |
| ---------------------------------- | --------------------------------------------------------------------------- |
| `:number`, `:integer`              | A number, or one rounded to a whole number                                  |
| `:percent`                         | 0.25 as "25%"                                                               |
| `:currency`                        | An amount of money, with `currency`                                         |
| `:unit`                            | A measurement, with `unit`, such as `kilometer`                             |
| `:offset`                          | A whole number with some added or taken away: "and 3 others"                |
| `:date`, `:time`, `:datetime`      | A date, a time, or both                                                     |
| `:string`                          | Text as it is; for choosing by it, as below                                 |
| `:l10n:list`, `:l10n:relativeTime` | "Ana, Ben and Cy", "in 3 days" ([effect-l10n's own](authoring.md#messages)) |

The function also gives the parameter its type in your code: `:integer` makes it a number, and `:date` a date.

An option's value goes between bars when it has a space, a slash or other punctuation, as in `timeZone=|Asia/Tokyo|`.

## Plurals

A message that depends on a number declares it and matches on it:

```mf2
.input {$count :integer}
.match $count
0   {{Your basket is empty}}
one {{{$count} item in your basket}}
*   {{{$count} items in your basket}}
```

- `.input` says how to read `$count`, for the whole message.
- `.match` picks the first variant that fits best: an exact number wins over a category.
- Each variant's text is in double braces. The third brace is a variable's own: `{{` `{$count}` ` items` `}}`.
- `*` fits everything, and every message that matches needs it.

`one` isn't the number 1. It is a **plural category**, and each language has its own: English has `one` and `*`, Japanese only `*`, and Polish four. So a translation has the variants its own language needs, not the source's:

```mf2
.input {$count :integer}
.match $count
0    {{Twój koszyk jest pusty}}
one  {{{$count} produkt w koszyku}}
few  {{{$count} produkty w koszyku}}
many {{{$count} produktów w koszyku}}
*    {{{$count} produktu w koszyku}}
```

You needn't remember them: a translation that lacks one gets a [`missing-plural-category`](diagnostics.md#project-diagnostics) warning that names it.

For places in an order, "1st, 2nd, 3rd", add `select=ordinal`:

```mf2
.input {$place :integer select=ordinal}
.match $place
one {{{$place}st}}
two {{{$place}nd}}
few {{{$place}rd}}
*   {{{$place}th}}
```

## Choosing by a word

`:string` matches a variable's text:

```mf2
.input {$role :string}
.match $role
admin {{You can edit this page.}}
*     {{Ask an administrator to edit this page.}}
```

Match on two variables by listing both, with a key for each:

```mf2
.input {$name :string}
.input {$count :integer}
.match $name $count
Ana one {{Ana has one item}}
Ana *   {{Ana has {$count} items}}
*   one {{{$name} has one item}}
*   *   {{{$name} has {$count} items}}
```

Write whole sentences in the variants, even if they repeat. A sentence put together from pieces can't be translated into a language that orders them differently.

## Markup

Markup marks a stretch of text, and leaves what it looks like to the app:

```mf2
Read the {#link}terms{/link} before you {#b}sign{/b}.
```

On the web, [`.parts()`](web.md#rich-text) gives the marked parts to render, and [the Svelte adapter](adapters.md#svelte-and-sveltekit) renders them as snippets. The [Apple](config.md#the-apple-target) and [Android](config.md#the-android-target) targets can write markup as Markdown and as HTML.

## Local variables

`.local` names a value made in the message, such as the same date shown two ways:

```mf2
.input {$start :datetime}
.local $day = {$start :date length=long}
.local $hour = {$start :time precision=minute}
{{Doors open on {$day} at {$hour}.}}
```

## Without the syntax

In TypeScript you can build the same messages with [`Mf`](authoring.md#building-messages-with-mf): plurals are an object, variables are values, and the compiler checks the keys. What comes out is MessageFormat 2.

For the whole language, see [the specification](https://github.com/unicode-org/message-format-wg/blob/main/spec/README.md). A mistake in a message is a finding with a [code](diagnostics.md) and a place in the file.
