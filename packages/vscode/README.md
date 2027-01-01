# effect-l10n for VS Code

Checks the MessageFormat 2 text in [effect-l10n](https://github.com/thomasfosterau/effect-l10n) messages as you write it: errors as you type, a preview of the message in each locale on hover, completion of variables and functions, which locales have a translation, and highlighting inside the string. Private until its first release.

It runs the language server your project has installed, so the messages are checked by the version you compile them with:

```sh
vp add -D @thomasfosterau/effect-l10n-language-service
```

| Setting                    | Default      | Meaning                                                                                                                                         |
| -------------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `effectL10n.sourceLocale`  | the config's | The locale of `Message.make` text                                                                                                               |
| `effectL10n.locales`       | the config's | The locales a source message is previewed in                                                                                                    |
| `effectL10n.functions`     | the config's | The names of the project's own functions                                                                                                        |
| `effectL10n.runConfig`     | `true`       | Run the project's config and catalogs when a file is saved, for the settings above and to show how many locales each message is translated into |
| `effectL10n.packageFolder` | `"."`        | The folder whose `node_modules` has the language service, when that isn't the workspace folder, as in a monorepo                                |

After installing or updating the language service, run **effect-l10n: Restart Language Server**. If nothing happens, the **effect-l10n** output channel says where it looked. A workspace you haven't trusted gets the highlighting alone, because the server is the project's own code.

## Building it

From this folder, build it and pack it as npm would, which fills in the versions `package.json` takes from the workspace; then make the `.vsix` from that and install it:

```sh
vp run build
vp pm pack --pack-destination /tmp/effect-l10n
cd /tmp/effect-l10n && tar xzf effect-l10n-vscode-*.tgz && cd package
vp dlx @vscode/vsce package --no-dependencies --out ../effect-l10n.vsix
code --install-extension ../effect-l10n.vsix
```

It bundles other libraries, whose licences are in `dist/licenses.md`.
