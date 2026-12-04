# @thomasfosterau/effect-l10n-cli

The `effect-l10n` command line. Private until its first release.

```sh
effect-l10n init                # a config, a sample catalog and translations, for the project detected
effect-l10n compile             # build every target once
effect-l10n watch               # build, then rebuild on each change, until Ctrl+C
effect-l10n validate            # diagnostics only, for CI; exits with 1 on an error
```

It is a thin wrapper over `NodeCompiler` from `@thomasfosterau/effect-l10n-node`. `Cli.command` is the `effect/cli` command tree and `Cli.run` runs it, for a host that provides its own services.

See [the CLI guide](../../docs/cli.md).
