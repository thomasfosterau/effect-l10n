# 0025. Unused messages are found by searching the app's text

- **Status:** Accepted
- **Date:** 2026-12-27

## Context

Messages outlive the code that showed them, and translators go on being asked for them. Finding them means reading the app, which the compiler doesn't otherwise do. The app may be TypeScript, Svelte, Swift or several of them, sharing one set of catalogs.

Options considered: asking a bundler which message modules it kept, which is exact but covers only the web and needs a full build; parsing each language, which needs a parser for each and a dependency for most; and searching the text for each message's name.

## Decision

- The config lists the app's code in `usedIn`. Without it nothing is searched, because a wrong guess at where the code is would report every message.
- Each target gives the names its code can call a message by (`accessors`), and a message that no file names by any of them is an `unused-message` warning. The search is of the text, so it works the same for every language.
- The search leans towards missing an unused message: a name in a comment counts as a use.
- It runs only when every target in the config is known and gives names, so not with `--target`, nor beside a custom target without `accessors`.
- Only `validate` looks. `compile`, `watch` and the Vite plugin run while a message is being added, before anything uses it.
- `usedIn` that matches no files is an error, since it would otherwise report every message.

## Consequences

- An unused message with a common word for an ID is missed.
- A message reached only through a name built at run time is reported though it is used. Naming it in a comment stops that, or a project can turn the finding off.
