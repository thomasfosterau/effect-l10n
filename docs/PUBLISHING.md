# Publishing

[Changesets](https://github.com/changesets/changesets) manages versions and changelogs; publishing is npm [trusted publishing](https://docs.npmjs.com/trusted-publishers) (OIDC) from the protected `release` environment. There is no `NPM_TOKEN`.

A package is `"private": true` until it ships a public API, and Changesets skips private packages. The PR that gives a package its first API removes `private` and adds a `minor` changeset, releasing it at the next version the public packages share. The core, web and Svelte packages and the language server are public; the others are still private.

## Release flow

1. A PR with a changeset merges into `trunk`.
2. The Release workflow ([release.yml](../.github/workflows/release.yml)) opens or updates the `chore: version packages` PR, which bumps versions and writes each `CHANGELOG.md`.
3. Merging that PR runs the `publish` job in the `release` environment, which runs `vp run release`: the build and `check:package`, then `vp pm publish -r --access public --no-git-checks -- --ignore-scripts` (pnpm, which skips versions npm already has and private packages, rewrites `catalog:` / `workspace:` specifiers and does the OIDC exchange), then `changeset git-tag`, whose tags the Changesets action pushes and turns into GitHub releases. A failed publish stops before tagging. There is no publish script, and the automated release path calls neither `npm` nor `pnpm` directly; the exceptional first-publish procedure below uses the npm CLI only for the packed tarball.

`vp run release:dry-run` builds, checks and shows what would be published, without publishing or tagging.

The release jobs install with `--ignore-scripts`, use no shared cache, and set `pnpm_config_verify_deps_before_run: "false"`, so no dependency script runs in a privileged job.

## One-time owner setup

1. Settings → Actions → General: allow GitHub Actions to create and approve pull requests.
2. Deploy [`alchemy.run.ts`](../alchemy.run.ts) for the `release` environment, the rulesets and the security settings (below).
3. For each package not yet on npm, follow **First publish / new package** below.
4. On npmjs.com, for each package: Settings → Trusted publisher → GitHub Actions, repository `thomasfosterau/effect-l10n`, workflow `release.yml`, environment `release`. Use the **Allowed actions** setting and deadline described below.

[`alchemy.run.ts`](../alchemy.run.ts) declares the `release` environment (deployments from `trunk` only, no required reviewers, since merging the version PR is the approval), the `trunk` and release-tag rulesets, immutable releases, Dependabot alerts, private vulnerability reporting and secret scanning with push protection. The owner runs it, never CI or an agent:

```sh
vp run github:plan     # what differs from the live settings
vp run github:deploy   # applies it
```

Both need a `GITHUB_TOKEN` with admin access to this repository, and `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` for the state store, from the environment or an untracked `.env`. A later plan shows any setting changed by hand.

## First publish / new package

npm can attach a Trusted Publisher only to a package that already exists. Check out the Version Packages PR head and confirm which package versions are absent from npm. Use the repository-pinned pnpm through `vp` for installation, building and packing; use the npm CLI only for login, tarball publication and logout. Publish **only the unpublished package(s)**. Do not use the release task for this manual step: it can publish other unpublished packages and create local tags.

```sh
vp install --frozen-lockfile
vp run -r build
PACK_DIR="$PWD/.first-publish"
mkdir -p "$PACK_DIR"
(cd <package-directory> && vp pm pack --pack-destination "$PACK_DIR")
npm login
npm publish "$PACK_DIR/<tarball>" --access public
npm logout
```

Run from the repository root. Replace `<package-directory>` with only the unpublished package's directory (`.` for a root package) and `<tarball>` with the filename printed by `vp pm pack`. Repeat only the pack, login, publish and logout steps for each additional unpublished package; never republish a version already on npm.

Do not push local tags, including with `git push origin --tags`. After the Version Packages PR merges, the release workflow skips versions already on npm and creates the tags and GitHub releases.

After the first publish creates the npm package, configure its Trusted Publisher on npmjs.com for GitHub Actions: repository `thomasfosterau/effect-l10n`, workflow `release.yml`, environment `release`. Under **Allowed actions**, enable **Allow `npm publish` / Direct publishing**. npm defaults new Trusted Publishers to staged publishing only; without this setting, the release workflow fails with `403 OIDC permission denied for this action`. Configure the Trusted Publisher within 2 days of running the release workflow so it does not expire; a new unused binding expires after 2 days.

## The VS Code extension

`packages/vscode` isn't on npm, so Changesets leaves it alone: raise `version` in its `package.json` and add to its `CHANGELOG.md` in the PR that changes it. The Marketplace never takes the same version twice. Publish by hand, from `trunk`, once the language server it needs is on npm:

1. The first time, create the publisher `thomasfosterau` at [marketplace.visualstudio.com/manage](https://marketplace.visualstudio.com/manage), signed in with a Microsoft account. The ID can't be changed, and has to match `publisher` in `package.json`.
2. Run `vp install --frozen-lockfile`, then `vp run effect-l10n-vscode#vsix`, which writes `packages/vscode/.pack/effect-l10n.vsix`. Install that file in VS Code and open a catalog, to see it work.
3. Upload the file on the publisher's page.

Editors built on VS Code, such as Cursor and VSCodium, take extensions from [Open VSX](https://github.com/eclipse/openvsx/wiki/Publishing-Extensions) instead. That needs an Eclipse account, its publisher agreement, a token, and a namespace called `thomasfosterau`; then `vp dlx ovsx publish packages/vscode/.pack/effect-l10n.vsix`, with the token in `OVSX_PAT`.
