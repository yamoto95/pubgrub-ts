# pubgrub-ts

> The **PubGrub** version-solving algorithm — the resolver behind [uv](https://github.com/astral-sh/uv), Poetry, Bundler, Dart's pub, and Swift Package Manager — as a zero-dependency TypeScript library. It solves "which version of what depends on what" constraint problems, and when there is no solution it **explains why in plain language**.

[![CI](https://github.com/yamoto95/pubgrub-ts/actions/workflows/ci.yml/badge.svg)](https://github.com/yamoto95/pubgrub-ts/actions/workflows/ci.yml)
[![CodeQL](https://github.com/yamoto95/pubgrub-ts/actions/workflows/codeql.yml/badge.svg)](https://github.com/yamoto95/pubgrub-ts/actions/workflows/codeql.yml)
[![npm](https://img.shields.io/npm/v/pubgrub-ts.svg?label=pubgrub-ts)](https://www.npmjs.com/package/pubgrub-ts)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

A PubGrub solver that **explains why**. Most resolvers stop at "no solution";
this one tells you, in plain language, which requirements collide and how. It is
a generic, pure-TypeScript core — not tied to npm or to any package manager — that
**solves deeply, explains failures, and lets you ask "what if?" before you install.**

> [!NOTE]
> An **independent, community implementation** of the PubGrub algorithm for
> TypeScript. It is not affiliated with the
> Dart [`pub`](https://github.com/dart-lang/pub) or Rust
> [`pubgrub-rs`](https://github.com/pubgrub-rs/pubgrub) projects; it implements
> the algorithm from their public specifications and credits them
> [below](#credits).

🇯🇵 日本語版は [README.ja.md](./README.ja.md) にあります。

## What it is — and isn't

- **It is** a *brain-only* component: give it versioned things that constrain
  each other by version range, and it returns either a solution (name → version)
  or a human-readable reason no solution exists.
- **It isn't** an installer. It never touches the filesystem or the network.
  You supply a small `provider` with two methods (`chooseVersion`,
  `dependencies`); the engine does the reasoning. "Deciding" and "installing"
  are deliberately separated — this is the deciding half, made generic.

Because the engine is generic, the same code resolves npm packages, plugin
manifests, internal services, IaC modules, game mods — anything with versions
and version-range requirements.

## Why not just use what exists?

| | resolves transitively? | explains failures? | what-if without installing? |
| --- | :---: | :---: | :---: |
| `npm` / `pnpm` / `yarn` install | yes | raw `ERESOLVE` chains | no |
| `syncpack` / `manypkg` | **no** (string compare only) | n/a | no |
| PubGrub inside other package managers (uv, Poetry, Bundler, pub, SwiftPM) | yes, for their own ecosystem | yes, in prose | n/a — not usable as a JS/TS library |
| Dependabot / Renovate | delegated to each ecosystem | no | no |
| **pubgrub-ts** | **yes** | **yes, in prose** | **yes** |

**Deep, explainable, and runnable before install — with a solver you can point at
anything that has versions, not just npm.**

## Packages

| Package | What it is |
| --- | --- |
| [`pubgrub-ts`](./packages/core) | The generic, registry-agnostic solver core. Zero dependencies. |
| [`pubgrub-ts-semver`](./packages/semver) | An npm-compatible semver `VersionSet` to plug into the core. |
| [`pubgrub-ts-workspace`](./packages/workspace) | A monorepo consistency CLI (`check` / `explain` / `plan` / `map`) built on the two above. |

## Quick start

### 1. CLI — check a monorepo, or plan an upgrade

Run it at the root of a workspace whose packages are listed in `pnpm-workspace.yaml`
or in the `workspaces` field of `package.json`, using `dir/*`, `dir/**`, literal
paths and `!pattern` exclusions (other glob syntax is an error; finding no package
is a failure). No new config files; it reads the `package.json` files you already
have and the npm registry.

```bash
# Is every workspace package's dependency tree jointly satisfiable?
npx pubgrub-ts-workspace check

# What-if: replace every declared react range with ^19 — does it still resolve?
# (nothing is installed)
npx pubgrub-ts-workspace plan react@^19

# Why is this package pinned where it is, and who requires it?
npx pubgrub-ts-workspace explain react
```

Flags: `--json` (machine-readable output; `check` and `plan`), `--ja` (Japanese
explanations), `--cwd <dir>` (run against another directory), `--help`, `--version`.
Exit codes: `0` satisfiable (for the dependencies it could check — see below),
`1` not satisfiable, no workspace packages found, or another error (such as an
unreadable `.npmrc`), `2` bad usage (unknown flag, missing argument, invalid range, a `--cwd` that does
not exist, registry settings it cannot understand), `3` `registry.npmjs.org` could
not be reached — an outage is never reported as a missing package.

`check`, `plan` and `explain` work on the workspace packages' own dependencies;
the root package and `devDependencies` are outside their scope. Like `map`, they
assume one version per package and read only `dependencies` (no peer, optional or
dev dependencies), so a tree your package manager installs with several copies of a
package can be reported as a conflict, and a peer-dependency conflict is not
detected. A workspace package is always used at its on-disk version, so a sibling
that asks for an older published version of it (`^1.0.0` while the local copy is
2.0.0) is reported as a conflict. Dependency specs that are not semver ranges
(`catalog:`, `npm:` aliases, git / `github:` / `file:` / `link:` specs, URLs,
dist-tags such as `latest`) are not resolved: they are left out and reported as
`not checked (unsupported spec): <name> (<spec>)`. The same kinds of spec inside
published packages' metadata are left out silently. `plan pkg@range` replaces the
range of `pkg` in every workspace package that declares it; if none does, it adds
`pkg@range` as an extra requirement.

A package whose registry is set to something other than `registry.npmjs.org`
(in `.npmrc`, `pnpm-workspace.yaml` or pnpm's global config) is never sent
there: every command leaves it out of the solve, and `check` / `plan` / `explain`
report it as "not checked". When the default registry itself is not
`registry.npmjs.org` (a company mirror, for example), that means every unscoped
dependency, and the commands say so, naming the registry. Whenever anything was
not checked, the success line reads `✓ satisfiable for the checked dependencies;
N not checked` instead of `✓ workspace constraints are satisfiable`; the exit code
is still `0`.
[SECURITY.md](./SECURITY.md) lists exactly which settings are read.

To see the dependency tree you actually have, `map` reads `pnpm-lock.yaml`
(lockfile v9 only; npm / yarn lockfiles are not supported) and writes one
self-contained HTML file with an expandable tree and a mind map:

```bash
# writes ./dependency-map.html; direct dependencies get a solver note on whether
# they could go higher (this contacts registry.npmjs.org)
npx pubgrub-ts-workspace map

# no network at all, no solver notes
npx pubgrub-ts-workspace map --offline

# also show owner avatars (tells GitHub the owners of your dependencies)
npx pubgrub-ts-workspace map --icons
```

`map` flags: `--out <file>` (relative to the current directory; default
`dependency-map.html` in the `--cwd` directory), `--offline`,
`--icons` (cannot be combined with `--offline`), `--json` (print the model, write
no HTML). Opening the generated file makes no network requests. See
[SECURITY.md](./SECURITY.md) for exactly what is read and sent. `map` exits `0`
when written, `1` for a lockfile or file error, `2` for bad usage (including a
`--cwd` that does not exist, or registry settings it cannot understand —
`--offline` still works then); when the registry cannot be reached, the affected
dependencies get a note saying so and `map` still exits `0`.

> **About `--icons`:** each avatar is picked from the `repository` field that the
> package declares about itself, and nothing verifies that field. A package can
> name any GitHub owner and get that owner's avatar, so an icon is not evidence
> of who published a package. Avatars belong to their owners and the generated
> file embeds copies of them, so think twice before sharing a map made with
> `--icons`.

```text
$ npx pubgrub-ts-workspace check
✓ workspace constraints are satisfiable
  @acme/api 1.4.2
  @acme/web 2.0.1
```

When constraints conflict it exits non-zero and prints a prose explanation — see
the [library example](#2-library--solve-your-own-version-problem) below for the
exact format.

### 2. Library — solve your own version problem

Pair the core with the semver `VersionSet`:

```ts
import { OfflineProvider, solve } from "pubgrub-ts";
import { compare, format, parse, parseRange, type SemVer, type SemverSet } from "pubgrub-ts-semver";

const provider = new OfflineProvider<SemVer, SemverSet>(
  new Map([
    ["app", [{ version: parse("1.0.0"), deps: new Map([["ui", parseRange("^2.0.0")]]) }]],
    ["ui", [
      { version: parse("2.0.0"), deps: new Map() },
      { version: parse("2.1.0"), deps: new Map() },
    ]],
  ]),
  compare,
);

const result = await solve({
  rootDeps: new Map([["app", parseRange("^1.0.0")]]),
  provider,
});

if (result.ok) {
  for (const [name, v] of result.solution) console.log(name, format(v));
  // app 1.0.0
  // ui 2.1.0
} else {
  console.log(result.explanation);
}
```

See [`packages/core`](./packages/core) for the provider contract and
[`packages/semver`](./packages/semver) for the semver range semantics.

### 3. Generic core — versions that aren't semver

The core knows nothing about semver. Here versions are plain numbers:

```ts
import { OfflineProvider, Ranges, solve } from "pubgrub-ts";

const cmp = (a: number, b: number) => a - b;
const exactly = (v: number) => Ranges.singleton(cmp, v);
const below = (hi: number) => Ranges.between(cmp, 0, hi); // [0, hi)

const provider = new OfflineProvider<number, Ranges<number>>(
  new Map([
    ["foo", [{ version: 2, deps: new Map([["bar", below(2)]]) }]],
    ["bar", [{ version: 1, deps: new Map() }, { version: 2, deps: new Map() }]],
  ]),
  cmp,
);

const result = await solve({ rootDeps: new Map([["foo", exactly(2)]]), provider });

if (result.ok) console.log([...result.solution]); // [ ['foo', 2], ['bar', 1] ]
else console.log(result.explanation);
```

## How it works

PubGrub is conflict-driven clause learning (CDCL) applied to version ranges.
Five pieces: **terms** (a version-range requirement or prohibition),
**incompatibilities** (sets of terms that can't all hold), **unit propagation**
(forcing the last open term of a near-satisfied incompatibility),
**conflict resolution** (synthesizing a root cause and backjumping so the same
dead end is never revisited), and **error reporting** (reading the learned
derivation tree back out as prose). For the algorithm in depth, see the
[primary sources](#credits) below.

## Security

Supply-chain hygiene is a first-class concern here — see [SECURITY.md](./SECURITY.md)
for the threat model, how to report a vulnerability, and the hardening applied to
this repository's CI (SHA-pinned actions, least-privilege tokens, egress
auditing, npm provenance, and no third-party CI services holding secrets).

## Contributing

Pull requests are open to collaborators only; to report a bug or propose a
change, open an issue. Setup, commands, and the changeset workflow are in [CONTRIBUTING.md](./CONTRIBUTING.md).
Maintainer release steps are in [RELEASING.md](./RELEASING.md).

## Credits

Implemented from primary sources, not ported:

- Natalie Weizenbaum's [PubGrub announcement](https://nex3.medium.com/pubgrub-2fb6470504f).
- The Dart [`pub` solver specification](https://github.com/dart-lang/pub/blob/master/doc/solver.md) (the implementation guide).
- [`pubgrub-rs`](https://github.com/pubgrub-rs/pubgrub) — read for API-design inspiration; **no code copied** (MPL-2.0).
- [`node-semver`](https://github.com/npm/node-semver) is used **only as a test oracle** (dev dependency), to cross-check `pubgrub-ts-semver`'s range semantics.

## License

[MIT](./LICENSE) © yamoto95
