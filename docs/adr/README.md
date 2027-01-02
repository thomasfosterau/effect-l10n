# Architecture decision records

Each record states one decision: the context that forced it, the decision, and its consequences. They record the decisions agreed while planning the roadmap; a newer ADR that supersedes one says so, and the old record is marked **Superseded** rather than deleted.

| ADR                                           | Decision                                                                 | Status                                                    |
| --------------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------- |
| [0001](0001-ts-first-authoring.md)            | TS-first authoring, with interchange round-trip for translators          | Accepted                                                  |
| [0002](0002-messageformat-2.md)               | Unicode MessageFormat 2 is the message syntax                            | Accepted                                                  |
| [0003](0003-effect-at-build-time-only.md)     | Effect only at build time; web output is plain JS                        | Accepted                                                  |
| [0004](0004-typed-native-accessors.md)        | Typed native accessors (Swift / Kotlin) beside resource files            | Accepted                                                  |
| [0005](0005-web-locale-strategies.md)         | Paraglide-style locale strategies for the web runtime                    | Accepted                                                  |
| [0006](0006-package-layout.md)                | The package layout                                                       | Superseded in part by [0007](0007-single-core-package.md) |
| [0007](0007-single-core-package.md)           | One core package under the owner's scope                                 | Superseded in part by [0013](0013-node-code-in-core.md)   |
| [0008](0008-selection-plans.md)               | Lower selection through plans, not variant flattening                    | Accepted                                                  |
| [0009](0009-web-output.md)                    | Web output: a module per message over generated helpers                  | Accepted                                                  |
| [0010](0010-apple-output.md)                  | Apple output: plural resources, selection and formatting in Swift        | Accepted                                                  |
| [0011](0011-web-split-layout.md)              | Web output: locales inlined by default, split by choice                  | Accepted                                                  |
| [0012](0012-framework-adapters.md)            | Framework adapters: thin packages over a core `adapter` subpath          | Accepted                                                  |
| [0013](0013-node-code-in-core.md)             | Node code joins the core package                                         | Accepted                                                  |
| [0014](0014-web-per-locale-layout.md)         | Web output: a tree per locale for per-locale builds                      | Accepted                                                  |
| [0015](0015-regional-variants.md)             | Regional variants: partial locales over translation layers               | Accepted                                                  |
| [0016](0016-message-builder.md)               | A typed builder for messages, beside MF2 strings                         | Accepted                                                  |
| [0017](0017-strict-translations.md)           | Typed translations, and missing ones fail the build                      | Accepted                                                  |
| [0018](0018-machine-translation.md)           | Machine translation through a translator seam, with provenance           | Accepted                                                  |
| [0019](0019-pseudo-locales.md)                | Pseudo-locales are generated when the project loads                      | Proposed                                                  |
| [0020](0020-time-zone.md)                     | A project time zone, which a request or page can override                | Accepted                                                  |
| [0021](0021-source-hashes.md)                 | Source hashes are versioned, and made from the parsed message            | Accepted                                                  |
| [0022](0022-vite-plugin.md)                   | The Vite plugin: files on disk or virtual modules                        | Accepted                                                  |
| [0023](0023-required-review.md)               | A project or message can require a person's review                       | Accepted                                                  |
| [0024](0024-localized-string-resources.md)    | `LocalizedStringResource` accessors                                      | Accepted                                                  |
| [0025](0025-unused-messages.md)               | Unused messages are found by searching the app's text                    | Accepted                                                  |
| [0026](0026-other-bundlers.md)                | Plugins for other bundlers share one session                             | Accepted                                                  |
| [0027](0027-android-output.md)                | Android output: plural resources, selection and formatting in Kotlin     | Accepted                                                  |
| [0028](0028-documentation-site.md)            | The documentation site is VitePress over `docs/`                         | Accepted                                                  |
| [0029](0029-exchange-formats.md)              | Exchange formats are values in the config, and XLIFF 2 is one            | Accepted                                                  |
| [0030](0030-editor-support.md)                | Editors check message text through a TypeScript plugin                   | Superseded by [0031](0031-language-server.md)             |
| [0031](0031-language-server.md)               | A language server checks message text on TypeScript 7                    | Accepted                                                  |
| [0032](0032-vscode-extension.md)              | The VS Code extension starts the project's own language server           | Accepted                                                  |
| [0033](0033-running-the-config-in-editors.md) | The language server runs the project's config when allowed               | Accepted                                                  |
| [0034](0034-compose-multiplatform-output.md)  | Compose Multiplatform is its own target, with formats read at build time | Accepted                                                  |

## Writing a new one

Copy [the template](template.md) to the next free number (`NNNN-short-title.md`), add it to the table above, and land it in the PR that implements the decision (or before it, when the decision needs agreeing first).
