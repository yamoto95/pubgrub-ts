# Security Policy

## Reporting a vulnerability

**Please do not open a public issue for security problems.**

Report privately through GitHub's
[Report a vulnerability](https://github.com/yamoto95/pubgrub-ts/security/advisories/new)
flow (the **Security** tab → *Report a vulnerability*). This keeps the report
confidential until a fix is available and lets us collaborate on the advisory.

Please include: affected package and version, a description and impact, and the
smallest reproduction you can manage.

We aim to acknowledge a report within **7 days** and to ship a fix or a clear
mitigation timeline within **30 days**. Coordinated disclosure is appreciated;
we'll credit reporters who want it.

## Supported versions

This project is pre-1.0. Security fixes target the **latest released minor** of
each package. Once a package reaches 1.0, this section will pin the supported
range.

## Threat model

All three packages have **no third-party runtime dependencies** (the semver and
workspace packages depend only on their sibling packages) and spawn no processes.
The two libraries perform no I/O at all; the workspace CLI reads files and opens
network connections only as described below:

- **`pubgrub-ts` / `pubgrub-ts-semver`** never read the filesystem or open
  network connections. The solver's only inputs are the `provider` methods you
  implement.
- **`pubgrub-ts-workspace`** reads workspace `package.json` files and registry
  settings, and fetches package metadata over HTTPS. The library form takes an
  injected `fetcher`; the CLI's default fetcher contacts `registry.npmjs.org`
  only (`map --icons` also contacts `avatars.githubusercontent.com`; see below).
  It performs **no installs** and runs **no lifecycle scripts** — it reasons
  about metadata, it doesn't execute packages.

### Registry settings: which names may reach `registry.npmjs.org`

`check`, `plan`, `explain` and `map` share one filter. A package name is sent
to `registry.npmjs.org` only when the setting that applies to it — its
`@scope`'s registry if any source sets one, else the default registry — resolves
to `https://registry.npmjs.org/` under the merge rule below. As in npm and pnpm,
an explicit `@scope:registry=https://registry.npmjs.org/` therefore wins over a
private default registry for that scope. Every other name is **withheld**: it is
never sent and it is left out of the solve (a dependency edge to it, or a `plan`
target, is dropped, so it cannot cause a conflict). `check`, `plan` and
`explain` report withheld names as **not checked** — they print `not checked
(not on registry.npmjs.org): <names>` to stderr, and the library outcomes carry
them as `unchecked`. That list may include names the final solution does not
need, because a name is recorded when it is dropped from any version of a
package's metadata, not only the chosen one. When the default registry itself is
not npmjs, every unscoped name is withheld; the three commands then also print
`the default registry is <url>, not registry.npmjs.org: unscoped dependencies are
not checked`, and whenever any name was withheld their success line reads
`✓ satisfiable for the checked dependencies; N not checked`. `map` reports nothing
of the kind.
Workspace packages are local and are never sent either.

**Settings read**, lowest to highest precedence (`<configDir>` is pnpm's config
directory: `$XDG_CONFIG_HOME/pnpm`, else `~/Library/Preferences/pnpm` on macOS,
`%LOCALAPPDATA%\pnpm\config` on Windows, and `~/.config/pnpm` elsewhere):

1. the npm global config: the file named by `npm_config_globalconfig`, else
   `$PREFIX/etc/npmrc` when `npm_config_prefix` or `PREFIX` is set in the
   environment (npm's built-in default prefix is not guessed);
2. `<configDir>/rc` (pnpm 10's global config);
3. the user config: `~/.npmrc`, or the file named by `npm_config_userconfig`;
   and, if pnpm would pick a different file, that one too (`pnpm_config_npmrc_auth_file`,
   `pnpm_config_userconfig`, or `npmrcAuthFile` in `<configDir>/config.yaml`);
4. `<configDir>/auth.ini` (pnpm 11's global config);
5. the project `.npmrc`;
6. `registry` and `registries` in `<configDir>/config.yaml`;
7. `registry` and `registries` in the project's `pnpm-workspace.yaml`;
8. the `npm_config_registry` / `npm_config_@scope:registry` environment variables;
9. the `pnpm_config_registry` / `pnpm_config_@scope:registry` environment variables.

Environment variable names match in any case. pnpm 11.6.0 itself reads, lowest
to highest: `~/.npmrc` (or its `npmrcAuthFile`), `<configDir>/auth.ini`, the
project `.npmrc`, `registry` in `config.yaml`, `registries` in
`pnpm-workspace.yaml`, and `pnpm_config_registry`. The other entries above are
read for npm users, for pnpm 10, or simply to be safe.

**Merging is conservative.** Once any source maps a scope (or the default) to a
registry other than npmjs, a later source that maps it back to npmjs does not
make it public. Precedence only decides which non-npmjs URL is kept.

Only `registry=` and `@scope:registry=` lines of the `.npmrc`-style files are
used (keys and values may be quoted, as npm allows); tokens and every other line
are discarded. From the YAML files only
`registry`, `registries` (and `npmrcAuthFile`) are used. A missing file is
skipped. A file that exists but cannot be read, or a YAML `registry` /
`registries` setting that cannot be parsed or has a shape this tool does not
understand, stops the command before anything is sent (fail closed); `map
--offline` still works, because it sends nothing. A YAML file that may hold
these settings (its text contains `registr`, `npmrcAuthFile` or a backslash) is
parsed whole, so if any part of it cannot be parsed — even a part
unrelated to registries — the commands are blocked the same way. `node_modules` is never read.
**Not read:** `.yarnrc.yml` and `publishConfig`. A package whose registry is
configured only there is treated as public npm; if that is your setup, add the
same `@scope:registry=` line to the project `.npmrc`, or use only `map --offline`.

### `pubgrub-ts-workspace map`

`map` has a larger footprint than `check`, so it is spelled out here.

**Files read.** `pnpm-lock.yaml` (lockfile v9 only), each importer's
`package.json`, and the registry settings above.

**Network.**
- Default: when explaining direct dependencies, package names are sent to
  `registry.npmjs.org` — the direct dependencies and, while solving, the
  packages in their transitive dependency closure — subject to the filter
  above. In addition, a name is **never** sent when every copy of it in the
  lockfile comes from a non-npm source (git, tarball, file, workspace or another
  registry). The solver treats such a name as having no registry data; when that
  makes an importer's declared dependencies fail, its notes say that a
  dependency not on `registry.npmjs.org` could not be checked.
- `--offline`: no network connections at all.
- `--icons`: additionally requests each package version's manifest from
  `registry.npmjs.org` and the owner's avatar from
  `avatars.githubusercontent.com`. This tells GitHub which owners your
  dependencies belong to. Redirects are followed, each request times out after
  10 s, and responses are size-capped (64 KiB for avatars, 1 MiB otherwise).
  `--icons` cannot be combined with `--offline`.

**Generated HTML.** It makes no network requests when opened: images are embedded
as data URIs, and the page carries a CSP of `default-src 'none'; img-src data:`
with inline script/style allowed by hash only. Lockfile and registry strings are
untrusted; they are embedded as JSON and inserted into the DOM with `textContent`
only (never `innerHTML`).

Because there is no runtime dependency tree, the realistic supply-chain risk is
the **build and release pipeline**, which is hardened as follows.

## Supply-chain hardening

Informed by recent ecosystem incidents (the *Shai-Hulud* self-propagating npm
worm, the *tj-actions/changed-files* tag hijack, and maintainer-token phishing):

- **Actions pinned to full commit SHAs**, not movable tags. A hijacked
  `v4`/`v2` tag cannot change what runs here. Dependabot updates the pins.
- **Least-privilege `GITHUB_TOKEN`.** Workflows default to `contents: read`;
  jobs escalate only the exact scopes they need (the release job alone gets
  `id-token`/`contents`/`pull-requests` write).
- **No pull requests from outside.** Only collaborators can open a pull
  request, and workflows from forks need approval before they run.
- **No secrets for untrusted code.** CI runs on `pull_request`, so fork PRs get
  a read-only token and no secrets — a malicious PR cannot exfiltrate anything.
- **Only listed actions run.** The repository allows GitHub's own actions plus
  the three third-party actions the workflows use, and requires every action
  to be pinned to a full commit SHA.
- **Egress auditing** via `step-security/harden-runner` on every job surfaces
  unexpected outbound connections (the signature of data exfiltration). It runs
  in `audit` mode today and can be tightened to `block` with an allowlist.
- **npm provenance.** Releases from the release workflow are published with
  provenance, producing a signed, verifiable link from each tarball back to this
  repo, commit, and workflow run. 0.1.0 is published by hand and carries no
  provenance; later releases from the release workflow do. The workflow
  authenticates to npm through OIDC Trusted Publishing, so no long-lived npm
  token is stored anywhere — see [RELEASING.md](./RELEASING.md).
- **No third-party CI services holding secrets.** Coverage and analysis stay on
  GitHub-native tooling (CodeQL); we deliberately avoid external uploaders that
  would require additional tokens.
- **Reproducible installs.** CI uses `pnpm install --frozen-lockfile`, and
  pnpm's build-script allowlist prevents arbitrary dependency lifecycle scripts
  from running. Dependabot uses a release **cooldown** so brand-new (potentially
  compromised) versions aren't adopted the minute they publish.

## Verifying a release

Once published, you can verify a package's provenance:

```bash
npm audit signatures
# or inspect the attestations of one package directly:
npm view pubgrub-ts dist.attestations
```

The second command shows the latest version; add `@<version>` to check another.
0.1.0 is published by hand and has no attestations, so it prints nothing for
0.1.0. Releases from the release workflow show a provenance attestation there.
