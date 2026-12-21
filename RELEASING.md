# Releasing

Releases are automated with [Changesets](https://github.com/changesets/changesets)
and the `.github/workflows/release.yml` workflow. This document is for
maintainers and covers the **one-time setup** plus the **routine flow**.

> **Repository slug:** the package metadata, badges, and links assume
> `github.com/yamoto95/pubgrub-ts`. If your repo lives elsewhere, find-and-replace
> `yamoto95/pubgrub-ts` across `package.json` files, `README*.md`, and
> `SECURITY.md` first. The `repository` URL **must** match the publishing repo or
> npm provenance will be rejected.
>
> **Default branch:** `.changeset/config.json` sets `baseBranch: "main"` and the
> workflows trigger on `main` and `master`. If your default branch is something
> else, update `baseBranch` to match.

## One-time setup

### On GitHub (repository settings)

- **General:** under *Pull requests*, allow pull requests from
  **collaborators only**. Outside contributors report bugs and propose changes
  in issues (see CONTRIBUTING.md). Turn off the wiki.
- **Settings → Code security:** enable *Dependabot alerts*, *Secret scanning*
  with *Push protection*, and *Private vulnerability reporting* (makes the
  SECURITY.md link work). Leave CodeQL's **default setup off**: the repository
  ships its own advanced workflow (`.github/workflows/codeql.yml`), and GitHub
  rejects that workflow's results while default setup is on.
- **Actions → General:**
  - *Actions permissions:* allow only actions created by GitHub plus these,
    which the workflows use: `pnpm/action-setup@*`, `changesets/action@*`,
    `step-security/harden-runner@*`. Require actions to be pinned to a full
    commit SHA.
  - *Fork pull request workflows:* require approval for all external
    contributors.
  - *Workflow permissions:* leave it at *read-only*; the workflows request the
    extra scopes they need per job. Enable *Allow GitHub Actions to create and
    approve pull requests* so the release job can open the "Version Packages"
    PR. GitHub has one setting for both; no review approval is required on
    `main` (below), so the approve half grants nothing in practice.
- **Branch ruleset** on the default branch, enabled **after the first push**
  (see [First publish](#first-publish-010-by-hand-before-the-first-push)): the
  branch has to exist, and the first push is a direct push. Require a pull
  request (zero approvals: a sole maintainer cannot approve their own PR) and
  the CI checks to pass; block force pushes and deletion.
  Note that this interacts with the release PR — see
  [The "Version Packages" PR and required checks](#the-version-packages-pr-and-required-checks).

### On npm (publishing auth)

The workflow publishes through **OIDC Trusted Publishing**: no long-lived npm
token is stored anywhere.

1. Publish each package once by hand (see [First publish](#first-publish-010-by-hand-before-the-first-push))
   so the names exist and you own them.
2. On npmjs.com, open each package → *Settings → Trusted Publishers* and add a
   GitHub Actions publisher: this repo, workflow `release.yml`.

The release job's `id-token: write` permission lets npm/pnpm exchange the OIDC
token automatically. To use a granular automation token instead, store it as
the repository secret `NPM_TOKEN` and add
`NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}` to the publish step's `env`.

Releases from the workflow are published with provenance (a signed
link from the tarball to this repo + commit + run). The workflow turns it on with
the `pnpm_config_provenance: "true"` environment variable — pnpm 11 reads this
setting only from `pnpm_config_*` variables, not `npm_config_*` — and it needs
the `id-token: write` permission the release job already declares.

## Routine release flow

1. **During development**, add a changeset with each user-facing change:
   ```bash
   pnpm changeset
   ```
2. **Merge to the default branch.** The release workflow runs and, when
   changesets are pending, opens (or updates) a **"Version Packages"** PR that
   bumps versions and writes changelogs.
3. **Review and merge that PR.** On the next run, the workflow publishes the
   bumped packages to npm with provenance.

Publishing runs `changeset publish` (the root `release` script). It publishes
each package whose version is not on npm yet, through `pnpm publish`, which
rewrites the internal `workspace:^` ranges to `^<version>` in the published
manifests. It also creates a git tag per published package
(`pubgrub-ts@0.1.1`, …); the action pushes those tags and creates a GitHub
Release for each. Each package's `prepack` script runs its build, so a stale
`dist/` cannot be published.

### The "Version Packages" PR and required checks

The workflow opens the "Version Packages" PR with the default `GITHUB_TOKEN`.
GitHub does not start workflows for events caused by that token, so CI does not
run on the PR, and if CI checks are required by the branch ruleset, the PR waits
for them forever. Two ways around it:

- **Close and reopen the PR** yourself. The reopen is your event, so CI runs.
  The action force-pushes the PR branch whenever `main` moves, which again
  starts no checks, so do this right before merging.
- **Give the action a different token**: a GitHub App installation token
  (e.g. from `actions/create-github-app-token`) or a fine-grained personal access
  token with *Contents* and *Pull requests* write on this repository, passed as
  `GITHUB_TOKEN` to the changesets step. Events from that token do start CI.

## First publish (0.1.0, by hand, before the first push)

0.1.0 is published from your machine **before anything is pushed to GitHub**.
The order matters: when no changesets are pending, the release workflow runs
`changeset publish` on every push to the default branch, including the very
first one. If you push before publishing by hand, CI attempts the publish
itself — it fails, because a package must exist on npm before a trusted
publisher can be added to it.

1. Check that the three names are free. Each of these should fail with `E404`:
   ```bash
   npm view pubgrub-ts
   npm view pubgrub-ts-semver
   npm view pubgrub-ts-workspace
   ```
2. Commit everything on a branch named `main` (`git branch -M main` renames the
   current one). `changeset publish` tags the current commit, so there must be
   one, and it should be the commit you are publishing.
3. Log in to npm as the account that will own the packages:
   ```bash
   npm login
   npm whoami
   ```
4. Build and publish:
   ```bash
   pnpm install --frozen-lockfile
   pnpm build
   pnpm changeset publish
   ```
   If the account has two-factor authentication on (it should), the publish
   asks for the one-time code from your authenticator app; enter it when
   prompted. Run this in a real terminal: without one, pnpm cannot ask and
   fails with `ERR_PNPM_OTP_NON_INTERACTIVE`. `changeset publish` publishes the
   packages in parallel, so only one of them may get to ask; if the others fail,
   publish them one at a time with `pnpm publish` in each package directory
   (`packages/semver` before `packages/workspace`), then create their tags by
   hand (`git tag pubgrub-ts-semver@0.1.0`, …).

   npm may **stage** a new package's first version instead of publishing it:
   the registry then shows a placeholder `0.0.0-stage`, and the real version
   goes live only after you approve it on npmjs.com (the package's *Staged
   Packages* tab, with 2FA). Approve all three, and check each with
   `npm view <name> versions`.
   This publishes the three packages at 0.1.0 (rewriting `workspace:^` to
   `^0.1.0`) and creates local tags `pubgrub-ts@0.1.0`,
   `pubgrub-ts-semver@0.1.0` and `pubgrub-ts-workspace@0.1.0`.
5. Create the empty repository `yamoto95/pubgrub-ts` on GitHub (no README,
   license or `.gitignore`), then push for the first time, with the tags:
   ```bash
   git remote add origin https://github.com/yamoto95/pubgrub-ts.git
   git push -u origin main --follow-tags
   ```
   The release workflow runs on this push, finds every version already on npm,
   and publishes nothing.
6. Now add the branch ruleset on `main` (see
   [On GitHub](#on-github-repository-settings)).

0.1.0 is published by hand and carries no provenance (npm can only attest a
publish made from supported CI); later releases from the release workflow do.

## Hardening you can add later

- Flip `step-security/harden-runner` from `egress-policy: audit` to `block` in
  `release.yml` with an allowlist (npm registry + sigstore endpoints
  `fulcio.sigstore.dev`, `rekor.sigstore.dev`, `tuf-repo-cdn.sigstore.dev`).
- Add a published-package verification step (`npm audit signatures`).
- Require signed commits on the default branch.
