# Diagnostics

Every problem the MessageFormat 2 engine reports is a `MessageFormatError` whose tagged `reason` has a `code`. Spec codes are the [MF2 error names](https://github.com/unicode-org/message-format-wg/blob/main/spec/errors.md). Lint codes are effect-l10n's own. Validation (`Validation.check`) reports the data model errors and lint warnings as `Diagnostic`s, and keeps going after the first.

| Code                          | Reason                      | Severity | Reported by | Meaning                                                                                                                           |
| ----------------------------- | --------------------------- | -------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `syntax-error`                | `InvalidSyntax`             | error    | parser      | The source isn't a well-formed message; `expected` says what the parser was looking for.                                          |
| `duplicate-option-name`       | `DuplicateOptionName`       | error    | parser      | A function or markup sets the same option twice.                                                                                  |
| `variant-key-mismatch`        | `VariantKeyMismatch`        | error    | validation  | A variant's number of keys differs from the number of selectors.                                                                  |
| `missing-fallback-variant`    | `MissingFallbackVariant`    | error    | validation  | No variant has only `*` keys.                                                                                                     |
| `missing-selector-annotation` | `MissingSelectorAnnotation` | error    | validation  | A selector's variable doesn't lead, through its declarations, to an expression with a function.                                   |
| `duplicate-declaration`       | `DuplicateDeclaration`      | error    | validation  | A variable is declared twice, or declared after an earlier declaration (or its own value) used it.                                |
| `duplicate-variant`           | `DuplicateVariant`          | error    | validation  | Two variants have the same keys (literal keys compared after NFC normalization).                                                  |
| `unused-local`                | `UnusedLocal`               | warning  | validation  | A `.local` variable is never used.                                                                                                |
| `unreachable-variant`         | `UnreachableVariant`        | warning  | validation  | A plural selector (`:number`, `:integer`, `:offset`, `:percent`) can never produce this key in the given locale (needs `locale`). |
| `bad-operand`                 | `BadOperand`                | error    | function    | A function can't use its operand's value or type; the expression falls back.                                                      |
| `bad-option`                  | `BadOption`                 | error    | function    | A function can't use an option's value, or a variable set an option that needs a literal.                                         |
| `bad-variant-key`             | `BadVariantKey`             | error    | function    | A selector can't compare against a key, such as a `:number` key that's no number or category.                                     |
| `unresolved-variable`         | `UnresolvedVariable`        | error    | formatter   | A variable is neither declared nor a parameter; it falls back to `$name`.                                                         |
| `unknown-function`            | `UnknownFunction`           | error    | formatter   | No function has this name, or it is a draft and `DraftFunctions` is off.                                                          |
| `bad-selector`                | `BadSelector`               | error    | formatter   | A selector's value can't select, so only `*` keys match it.                                                                       |
| `unsupported-operation`       | `UnsupportedOperation`      | error    | function    | A function accepts the request but can't carry it out, such as `:unit` with `usage`.                                              |

Function errors (`FunctionError`) come from a function handler while a message is formatted; the formatter reports them, and its own resolution errors, alongside the output rather than instead of it. A message with data model errors formats as `{�}`. A `bad-option` usually leaves out just that option and a `bad-variant-key` just that key, while `bad-operand` and `unsupported-operation` make the expression fall back.

The parser reports `duplicate-option-name` because the data model's options are a record, which can't hold a duplicate. A variable declared twice is always `duplicate-declaration`, so there's no separate shadowing warning.

## Project diagnostics

The project loader (`Project.load`) reports every finding above for each source message and translation, plus its own, as the root entry's `Diagnostic`, with the `file`, `messageId` and `locale` it was found at. The config's `severities` overrides any code's severity, or turns it `off`; a key that isn't one of the codes on this page is a `ConfigError`.

| Code                               | Reason                           | Severity | Meaning                                                                                              |
| ---------------------------------- | -------------------------------- | -------- | ---------------------------------------------------------------------------------------------------- |
| `invalid-message-id`               | `InvalidMessageId`               | error    | An ID isn't dot-separated identifiers (`[A-Za-z][A-Za-z0-9_]*`).                                     |
| `duplicate-message-id`             | `DuplicateMessageId`             | error    | Two messages, in one catalog file or several, have the same ID.                                      |
| `message-id-collision`             | `MessageIdCollision`             | error    | Distinct IDs mangle to the same identifier on a platform, such as `fooBar` / `foo_bar`.              |
| `unknown-variable`                 | `UnknownVariable`                | error    | A translation reads a variable its source message doesn't.                                           |
| `selector-mismatch`                | `SelectorMismatch`               | error    | A translation selects on a variable through a different function than its source.                    |
| `missing-variable`                 | `MissingVariable`                | warning  | A translation never reads one of its source's parameters.                                            |
| `missing-plural-category`          | `MissingPluralCategory`          | warning  | A plural selector has no variant for some of the target locale's CLDR plural categories.             |
| `typescript-translations-disabled` | `TypeScriptTranslationsDisabled` | warning  | A TypeScript translation module was skipped; set `translations.modules` to `true` to load it.        |
| `stale-translation`                | `StaleTranslation`               | warning  | The text a translation was made from, or the message's context, changed since. `changed` says which. |
| `unreviewed-translation`           | `UnreviewedTranslation`          | error    | Nobody has reviewed a translation whose message, or the config, has `requiresReview`.                |
| `markup-mismatch`                  | `MarkupMismatch`                 | warning  | A translation leaves out markup its message has (`missing`), or has markup it doesn't (`unknown`).   |
| `untranslated`                     | `Untranslated`                   | warning  | A translation into another language is the source text word for word, and nobody has vouched for it. |
| `too-long`                         | `TooLong`                        | warning  | A translation's longest variant is longer than its message's `maxLength`.                            |
| `extra-translation`                | `ExtraTranslation`               | warning  | A translation's message is no longer in the source.                                                  |
| `unknown-locale`                   | `UnknownLocale`                  | error    | A file holds translations for a locale the config lists in neither `locales` nor `layers`.           |
| `duplicate-translation`            | `DuplicateTranslation`           | warning  | A message has two translations in one locale; the first by file name is used.                        |
| `missing-translation`              | `MissingTranslation`             | error    | No locale in a full locale's chain, the source excepted, has a translation of a message.             |
| `translator-failed`                | `TranslatorFailed`               | error    | `translate`'s translator couldn't draft a translation (the model's call failed).                     |

`untranslated` skips a translation that `requiresReview` would accept (`translated`, `reviewed` or `final`), a `doNotTranslate` message, text with no letters outside its placeholders, and a locale with the source's language and script. Where a word is the same in both languages, such as "Status" in German, record it with `effect-l10n review` or set the entry's `state`.

`too-long` counts text by grapheme cluster, so an accented letter or an emoji sequence is one character; each placeholder by the length of its source, so `{$name}` counts 7; and markup not at all.

One more rule is planned but not implemented: `no-raw-strings-in-ui` would flag raw string literals in UI code that should be messages. It belongs in an oxlint/ESLint plugin (a separate package), not in `validate` or compile.

A config that doesn't decode fails the load with `ConfigError`, a module that doesn't load with `ModuleLoadError` (with its line and column when the runtime gives them), and a malformed translation file with `TranslationFileError`.

## Compiler diagnostics

The compiler (`Compiler.build`) reports the project's findings, then each target's, in its `BuildResult`. Severities come from the config's `severities` as above.

| Code                  | Reason               | Severity | Meaning                                                                                                                                                                            |
| --------------------- | -------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `unsupported-feature` | `UnsupportedFeature` | error    | A target can't express part of a message, such as selection on a `:string` or `:date` formatting, and has no accessor code, or its platform can't format it as the reference does. |
| `unknown-target`      | `UnknownTarget`      | error    | A config target has no compiler implementation (made with `defineTarget` rather than a target package).                                                                            |
| `unused-message`      | `UnusedMessage`      | warning  | Nothing in the code that `usedIn` lists uses a message; only `validate` looks, and only for a config with [`usedIn`](authoring.md#unused-messages).                                |
| `target-failed`       | `TargetFailed`       | error    | A target's options didn't decode, or its `emit` failed. The other targets still run.                                                                                               |

A build fails with `CompileError` when the project can't be loaded (`ConfigError`, `ModuleLoadError`, `TranslationFileError`) or its output can't be written (`OutputError`, code `output-error`, such as a file outside the target's directory). A target's own failure is `TargetError` (code `target-error`), which the compiler reports as `target-failed`.

## Rendering

`Report.locate` places a diagnostic in its file. A MessageFormat 2 span is an offset into the message's source; `locate` finds that source as a whole string literal in the catalog or translation file (a template literal, a double-quoted or JSON string, or a single-quoted string) and maps the offset through the literal's escapes, so it lands on the right line and column. Without a span, it points at the start of the message.

| Renderer        | Output                                                                                                                                                   |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Report.text`   | One block per finding: `error[code]: message (id, locale)`, the file and position, and a code frame. No colours.                                         |
| `Report.json`   | A JSON array of `JsonDiagnostic`: `severity`, `code`, `message`, and `file`, `messageId`, `locale`, `line`, `column`, `endLine`, `endColumn` when known. |
| `Report.github` | GitHub Actions workflow commands (`::error file=…,line=…,col=…,title=code::message`), which annotate the pull request.                                   |

Colours, `Cause.pretty` and the Vite overlay belong to the CLI and the Vite plugin.
