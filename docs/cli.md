# The CLI

> [!WARNING]
> Experimental: commands and flags will change before 1.0.

`@thomasfosterau/effect-l10n` installs an `effect-l10n` binary (`vp add -D @thomasfosterau/effect-l10n effect`, then `vp exec effect-l10n`). It runs the [compiler](compiler.md) on Node, so it needs Node 22.18 or later, which loads the config and catalogs as TypeScript.

```sh
effect-l10n init
effect-l10n compile
```

## Commands

| Command     | What it does                                                                                                        |
| ----------- | ------------------------------------------------------------------------------------------------------------------- |
| `init`      | Writes `effect-l10n.config.ts`, a sample catalog and an empty translation file per locale besides the source locale |
| `compile`   | Builds every target once and writes its files                                                                       |
| `watch`     | Builds, then builds again after each change under the project root, until interrupted with Ctrl+C                   |
| `validate`  | Loads and compiles the project without writing anything, and looks for unused messages; for CI                      |
| `translate` | Asks the config's `translator` to draft every missing or stale translation, and writes the drafts                   |
| `review`    | Records that a person has reviewed translations as they are                                                         |
| `status`    | Counts each locale's translations: current, new, stale and missing                                                  |
| `sync`      | Records what each translation was made from, and with `--prune` deletes those whose message is gone                 |
| `export`    | Writes each locale's texts as flat JSON or XLIFF, for translation tools                                             |
| `import`    | Reads them back                                                                                                     |
| `migrate`   | Imports another library's message files as a catalog and translations                                               |

`compile`, `watch` and `validate` take `--target <name>` (`-t`), repeatable, to build only some of the config's targets. `compile` and `watch` take `--out-dir <dir>` to write somewhere other than the config's `outDir`. `watch` runs each build as a new `compile` process, so an edit to any module counts, the config and the modules a catalog, translation or config imports included.

`init` looks at the project root: a `vite.config.*` or a `vite` dependency gets the web target, a `Package.swift`, `.xcodeproj` or `.xcworkspace` gets the Apple target, an Android module (a `build.gradle` or `build.gradle.kts` with an Android plugin, or an `AndroidManifest.xml`, there or one folder down) gets [the Android target](android.md), and a project with none of them gets the web target. The Android target needs the module's `namespace`, which `init` reads from the app module's build file, or from the only one that has a namespace; otherwise it asks, or without a terminal or with `--yes` fails until `--android-namespace com.example.app` says it. The accessors go in that namespace's `l10n` package. `--source-locale` (default `en`), `--locales en,de,fr` and `--target web|apple|android` override what it would choose. `--translation-modules` opts in to executing TypeScript translation modules by writing `translations.modules: true`; without it, the scaffold is JSON-only. In a terminal it asks for the locale and target options, starting from those; `--yes` (`-y`) doesn't. It won't replace an existing config without `--force`, and never replaces the other files.

`translate` takes `--locale <code>`, repeatable, to draft only some locales, `--concurrency <n>` for how many requests to have in flight (4 by default), and `--dry-run` to report the drafts without writing them. It saves each draft as it arrives, in the file of the stale translation it replaces or in `<dir>/<locale>.json`, with state `new` and an `origin` naming the model, and reports a draft the source's checks reject (an unknown variable, say) or a translator failure (`translator-failed`) instead of writing it. See [machine translation](authoring.md#machine-translation).

`review` needs `--by <name>`, and at least one of `--message <id>`, `--locale <code>` and `--file <path>` (relative to the translations directory), each repeatable; together they narrow. `--all` reviews everything. A translation with an error, such as an unknown variable, isn't reviewed and the command fails; the others are still recorded. It fails without writing anything if a flag matches no JSON translation. See [requiring review](authoring.md#requiring-review).

`status` prints a table, or a JSON array with `--format json`, of what each locale shows for the messages it can translate:

- **Translated**: a current translation. A regional variant that inherits its parent's counts by that one, and one that shows the source text by design, as `en-AU` does in an `en` project, is translated.
- **New**: a current translation still in state `new`, such as a draft nobody has reviewed.
- **Stale**: the source changed after it was translated.
- **Missing**: no translation.

**Coverage** is the share that is translated or new, rounded down. `--locale <code>`, repeatable, shows only some locales, and `--threshold <percent>` exits with 1 when any shown is below it, so CI can fail on it. `Coverage.make` gives the same numbers from code, and `Coverage.statuses` each message behind them.

`sync` gives each JSON translation that has no `sourceHash` or `contextHash` the hash of today's, so that a later change to its source shows it as stale. Without one a translation always counts as current. It leaves the text, the state and the hashes there are, so it never hides that a translation is stale. It lists translations whose message is gone, and `--prune` deletes them. A renamed message is a new one unless its `id` option keeps the old ID, so rename before you prune. `status` shows what is stale or missing.

`export` and `import` take the files' path, such as `'flat/{locale}.json'` (quoted, for the shell). The extension says the format: `.json` for flat JSON, or that of a format in the config's `exchange`, such as `.xlf`. For flat JSON, `export` writes a file for the source locale and one for each other locale, with only the translations it has. `import` reads whichever of them are there and writes what is new or changed into the project's translation files, in the state its file gives, or else `--state` (`translated` by default). It reports a text with an error, such as an unknown variable, instead of importing it, and exits with 1. `--dry-run` writes nothing. See [translation tools](interchange.md#translation-tools).

`migrate` imports another library's messages: `--from formatjs`, `paraglide` or `i18next`, then the files to read, such as `'locales/{locale}/{namespace}.json'` (quote it, so that the shell leaves the braces alone). The source locale's messages become a catalog, `--catalog <file>` or `migrated` where the config has its catalogs (`src/migrated.messages.ts`), and the other locales' become translations in `<dir>/<locale>.json`. It prints each message that it can't convert and exits with 1 if there are any, but still writes the rest. `--dry-run` writes nothing. It won't replace the catalog, or a translation the project has, without `--force`. See [moving a project](interchange.md#moving-a-project).

## Flags

Every command takes:

| Flag                            | Default                 | What it does                                                                                                                          |
| ------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `--cwd <dir>`                   | the current directory   | The project root                                                                                                                      |
| `--config <file>` (`-c`)        | `effect-l10n.config.ts` | The config, relative to `--cwd`                                                                                                       |
| `--format pretty\|json\|github` | `pretty`                | How diagnostics are printed: code frames, a JSON array of [`JsonDiagnostic`](diagnostics.md#rendering), or GitHub Actions annotations |
| `--log-level <level>`           | `info`                  | How much goes to stderr: `debug`, `info`, `warn`, `error` or `none`                                                                   |

`--help`, `--version`, `--completions <shell>` and `--wizard` (which asks for a command's flags) are built in.

## Output and exit codes

Diagnostics go to stdout, in the chosen format and nothing else, so `--format json` can be piped. Progress, the summary and failures go to stderr. Colour is on in a terminal, unless `NO_COLOR` is set; `FORCE_COLOR` turns it on elsewhere.

| Exit code | When                                                                                                                                      |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `0`       | The build has no errors (it may have warnings)                                                                                            |
| `1`       | A finding is an error, a locale is below `status --threshold`, the config or a file couldn't be loaded or written, or the flags are wrong |
| `130`     | `watch` was interrupted                                                                                                                   |

In CI:

```yaml
- run: vp exec effect-l10n validate --format github
```
