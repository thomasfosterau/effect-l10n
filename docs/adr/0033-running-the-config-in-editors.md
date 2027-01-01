# 0033. The language server runs the project's config when allowed

- **Status:** Accepted
- **Date:** 2027-01-01

## Context

An editor should show which translations a message has. Most message IDs come from the message's place in a catalog, and the locales and their fallbacks from the config, so nothing short of running both gives the right answer. The server of [ADR 0031](0031-language-server.md) runs neither, because that is the project's code.

## Decision

- The server runs the config and catalogs when the editor sets `runConfig`, which is off by default. The VS Code extension sets it, since it starts the server only in a trusted workspace ([ADR 0032](0032-vscode-extension.md)).
- Each run is a new process, which loads the project with the core's own loader, prints the status of each message and exits. A module that Node has loaded can't be loaded afresh, and project code that throws or hangs doesn't take the server with it.
- It runs when a file with messages is first opened, and again when a source or JSON file in the project is saved. A newer save ends the run before it.
- The source locale, the locales and the project's own functions come from the config too, unless the editor sets them, so a project writes them once.
- The project is the nearest directory above the file with an `effect-l10n.config.ts`, no higher than the workspace folder.
- A run reports messages by file and text, which is all that the server's reading of a file has in common with a loaded catalog.
- The status is an inlay hint, which the protocol has, rather than a decoration only VS Code could draw.

## Consequences

- Until the first run ends, a file is checked as though there were no config, so a function of the project's own is briefly marked as unknown.
- Two messages in one file with the same text show nothing if their statuses differ, and neither does text that isn't saved.
- A message written in one file and put in a catalog by another shows nothing.
- A project whose config has another name isn't found.
- Saving a file costs a process and a load of the whole project.
- When a run fails, the last status stays and the reason is logged.
