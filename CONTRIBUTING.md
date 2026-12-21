# Contributing

Thanks for your interest! This is a small, focused codebase.

## Issues and pull requests

Pull requests from outside the repository are turned off: only collaborators
can open one. To report a bug, share a failing case, or propose a change, open
an issue. To report a security problem, see [SECURITY.md](./SECURITY.md).

The rest of this page is for working on the code locally and for collaborators.

## Prerequisites

- **Node.js ≥ 22.13** for development. pnpm 11, which this repo uses, does not
  run on older Node. (The published packages themselves support Node ≥ 20.)
- **pnpm** (the repo pins a version via `packageManager`; `corepack enable` will
  use the right one automatically)

## Setup

```bash
pnpm install
```

That's it — there are no build steps required before running tests (the test
suite imports each package's TypeScript source directly).

## Everyday commands

| Command | What it does |
| --- | --- |
| `pnpm test` | Run the whole test suite once |
| `pnpm test:watch` | Re-run tests on change |
| `pnpm test:coverage` | Run tests with a V8 coverage report (`coverage/`) |
| `pnpm typecheck` | Strict TypeScript check across the workspace |
| `pnpm lint` | Biome lint + format check |
| `pnpm format` | Auto-fix formatting with Biome |
| `pnpm build` | Build all packages with tsup (ESM + CJS + types for `pubgrub-ts` and `pubgrub-ts-semver`; ESM + types for `pubgrub-ts-workspace`) |

Before opening a PR (collaborators), make sure `pnpm lint`, `pnpm typecheck`, `pnpm test`,
and `pnpm build` all pass. CI runs the tests and build on Node 22 and 24 (Linux,
plus Windows and macOS on 22). Because pnpm does not run on Node 20, CI checks
Node 20 separately: it installs and builds on Node 22, then runs the test suite
on Node 20 with `node node_modules/vitest/vitest.mjs run`.

## Project layout

```
packages/core       → pubgrub-ts            (generic solver, zero deps)
packages/semver     → pubgrub-ts-semver     (npm semver VersionSet)
packages/workspace  → pubgrub-ts-workspace  (monorepo CLI)
```

## Tests

We work test-first. New behavior and bug fixes should come with a test that fails
before the change and passes after. The solver has golden tests
(`packages/semver/test/`) and property-based tests (fast-check); semver range
parsing is cross-checked against `node-semver` as an oracle. If you change
explanation wording, update the golden strings in the same commit.

## Changesets

Any user-facing change needs a changeset so it shows up in the changelog and
triggers a version bump:

```bash
pnpm changeset
```

Pick the affected packages and bump level, write a short summary, and commit the
generated file in `.changeset/` with your change.

## Style

Formatting and linting are handled by [Biome](https://biomejs.dev) — run
`pnpm format`. Match the surrounding code: clear names, comments that explain
*why* rather than *what*, and small focused modules.

## Reporting security issues

Please don't file public issues for vulnerabilities — see [SECURITY.md](./SECURITY.md).
