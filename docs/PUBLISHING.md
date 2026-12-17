# Publishing

[Changesets](https://github.com/changesets/changesets) manages versions and changelogs; publishing is npm [trusted publishing](https://docs.npmjs.com/trusted-publishers) (OIDC) from the protected `release` environment. There is no `NPM_TOKEN`.

A package is `"private": true` until it ships a public API, and Changesets skips private packages. The PR that gives a package its first API removes `private` and adds a `minor` changeset, releasing it as `0.1.0`. The core, web and Svelte packages are public; the Apple target and the testing helpers are still private.

## Release flow

1. A PR with a changeset merges into `trunk`.
2. The Release workflow ([release.yml](../.github/workflows/release.yml)) opens or updates the `chore: version packages` PR, which bumps versions and writes each `CHANGELOG.md`.
3. Merging that PR runs the `publish` job in the `release` environment, which runs `vp run release`: the build and `check:package`, then `vp pm publish -r --access public --no-git-checks -- --ignore-scripts` (pnpm, which skips versions npm already has and private packages, rewrites `catalog:` / `workspace:` specifiers and does the OIDC exchange), then `changeset git-tag`, whose tags the Changesets action pushes and turns into GitHub releases. A failed publish stops before tagging. There is no publish script, and the release path calls neither `npm` nor `pnpm` directly.

`vp run release:dry-run` builds, checks and shows what would be published, without publishing or tagging.

The release jobs install with `--ignore-scripts`, use no shared cache, and set `pnpm_config_verify_deps_before_run: "false"`, so no dependency script runs in a privileged job.

## One-time owner setup

1. Settings → Actions → General: allow GitHub Actions to create and approve pull requests.
2. Settings → Environments → `release`: deployment branches limited to `trunk`; no required reviewers (merging the version PR is the approval).
3. npm configures a trusted publisher only on an existing package, so publish each package's first version by hand, from a clean `trunk`: `vp install --frozen-lockfile`, `vp run release:dry-run`, then `vp run release`, then `git push origin --tags`.
4. On npmjs.com, for each package: Settings → Trusted publisher → GitHub Actions, repository `thomasfosterau/effect-l10n`, workflow `release.yml`, environment `release`.
