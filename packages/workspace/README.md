# pubgrub-ts-workspace

A monorepo **version-consistency CLI** powered by [`pubgrub-ts`](https://www.npmjs.com/package/pubgrub-ts).
It resolves your whole workspace — including transitive dependencies pulled from
the npm registry — and, when things don't fit, explains why in plain language.

Unlike `syncpack` / `manypkg`, which compare declared version *strings*, this
actually solves the constraint problem against registry metadata, so it catches
conflicts that only appear deep in the dependency graph.

```bash
# one-off, no install:
npx pubgrub-ts-workspace check

# or add to a repo:
npm install -D pubgrub-ts-workspace
```

## Commands

Run at the root of a workspace whose packages are listed in `pnpm-workspace.yaml`
(`packages:`, as a block list or `[...]`) or in the `workspaces` field of the root
`package.json` (an array, or `{ "packages": [...] }`). Supported patterns: `dir/*`,
`dir/**` (any depth, skipping `node_modules`, `bower_components` and dot-directories),
literal paths, and `!pattern` exclusions; any other glob syntax (`{…}`, `[…]`, `?`,
`*` inside a name) is an error. A package without a valid semver `version` still
counts, as `0.0.0`. `workspace:^` / `workspace:~` mean `^` / `~` of that workspace
package's version, and a `workspace:` dependency on a package that is not in the
workspace is a failure. Finding no workspace package at all is a failure, not a pass. No new config files — it reads
the `package.json` files you already have and fetches the rest from npm.

```bash
# Is every workspace package's dependency tree jointly satisfiable?
pubgrub-ts-workspace check

# What-if: would changing one dependency's range still resolve? Nothing is installed.
pubgrub-ts-workspace plan react@^19

# What version does a package resolve to, and who requires it?
pubgrub-ts-workspace explain react
```

Flags: `--json` (machine-readable output; `check` and `plan`), `--ja` (Japanese
explanations), `--cwd <dir>` (target another directory), `-h` / `--help`,
`-v` / `--version`.

`plan pkg@range` replaces the range of `pkg` in every workspace package that
declares it, then solves again; if no workspace package declares `pkg`, it adds
`pkg@range` as an extra requirement instead. If `pkg` is itself a workspace
package, it requires that package's on-disk version to be in `range`. The range is
required: `plan react` without `@<range>` is an error.

The model behind `check` / `plan` / `explain` is the same as `map`'s: one version
per package, and only `dependencies` are read — no peer, optional or dev
dependencies. npm, pnpm and yarn can install several versions of a package side by
side, so a tree they install fine can be reported as a conflict, and a
peer-dependency conflict is not detected. A workspace package is always used at its
on-disk version: a sibling that asks for an older published version of it (say
`"@corp/utils": "^1.0.0"` while the local copy is 2.0.0) is reported as a conflict,
although npm and pnpm would fetch 1.x from the registry.

Dependency specs that are not semver ranges — `catalog:`, `npm:` aliases,
git / `github:` / `file:` / `link:` specs, URLs and dist-tags such as `latest` —
are not resolved. Such a dependency of a workspace package is left out of the
solve and printed to stderr as `not checked (unsupported spec): <name> (<spec>)`.
The same kinds of spec inside a published package's metadata (a transitive
`npm:` alias, for example) are left out without a message.

A package whose registry is set to something other than `registry.npmjs.org`
(in `.npmrc`, `pnpm-workspace.yaml` or pnpm's global config) is never sent
there: every command, `map` included, leaves it out of the solve, and `check` /
`plan` / `explain` print `not checked (not on registry.npmjs.org): <names>` to
stderr. When the default registry itself is not `registry.npmjs.org` (a company
mirror, for example), every unscoped dependency is left out, and they also print
`the default registry is <url>, not registry.npmjs.org: unscoped dependencies are
not checked`. See
[SECURITY.md](https://github.com/yamoto95/pubgrub-ts/blob/main/SECURITY.md) for
exactly which settings are read.

```text
$ pubgrub-ts-workspace check
✓ workspace constraints are satisfiable
  @acme/api 1.4.2
  @acme/web 2.0.1
```

When any dependency was not checked (either reason above), the first line reads
`✓ satisfiable for the checked dependencies; N not checked` instead; the exit code
is still `0`. Problems that are not a conflict — no workspace package found, or a
`workspace:` dependency on a package outside the workspace — are printed as
`✗ <message>`; a conflict is printed under `✗ no valid solution`.

Exit codes for `check` / `plan` / `explain`: `0` satisfiable (for the dependencies
that were checked), `1` no solution, no workspace packages found, a `workspace:`
dependency on a package outside the workspace, or another error such as an
unreadable `.npmrc` (the message goes to stderr), `2` bad usage
(unknown flag, missing argument, an invalid range such as `plan react@latest`, a
`--cwd` that does not exist, an unsupported workspace pattern, registry settings it
cannot understand), `3` `registry.npmjs.org` could not be reached (a non-404 error
status, a network error, or no answer within 30 seconds; stderr says
`could not reach registry.npmjs.org (<pkg>): <detail>`). An outage is never reported
as a missing package. Errors print a message, not a stack trace. You can run `check`
in CI as a check of the model above; it does not replace an install. `--json` emits
`{ "ok": true, "solution": { … }, "unchecked": […], "skipped": […] }` or
`{ "ok": false, "explanation": "…", "unchecked": […], "skipped": […] }`, where
`skipped` lists `<name> (<spec>)` for the unsupported specs; for `plan` it also has
`"overridden": […]`. In text mode `plan` prints
`replaced the declared range in: <names>` to stderr when it replaced any.

### `map` — see the dependency tree you actually have

```bash
pubgrub-ts-workspace map [--out <file>] [--offline] [--icons] [--json] [--ja] [--cwd <dir>]
```

Reads `pnpm-lock.yaml` (lockfile v9 only; npm / yarn lockfiles are not supported)
and writes one self-contained HTML file with an expandable tree, search, and a
mind map. Each direct dependency gets a solver note on whether it could go
above the locked version. The reasoning assumes one version per package and
ignores peer dependencies; when an importer's declared dependencies already need
several copies of some package, or depend on a package that could not be checked
because it is not on `registry.npmjs.org`, its notes say so instead of guessing.

- Default: asks `registry.npmjs.org` for package metadata — the direct
  dependencies' and, while solving, that of their transitive dependencies,
  except names whose registry is not npmjs (see above).
  Progress (`explaining <importer> (i/n)…`) goes to stderr.
- `--offline`: no network at all; no solver notes.
- `--icons`: also fetches each package's manifest from `registry.npmjs.org` and
  its owner's avatar from `avatars.githubusercontent.com`, so GitHub learns the
  owners of your dependencies. Cannot be combined with `--offline`.
  The avatar comes from the `repository` field each package declares about
  itself, which nothing verifies, so an icon is not evidence of who published
  a package. Avatars belong to their owners and are embedded in the file, so
  think twice before sharing a map made with `--icons`.
- `--out <file>`: output path, resolved against the current directory (default:
  `dependency-map.html` in the `--cwd` directory).
- `--json`: prints the model as JSON instead of writing HTML.

Drift between a `package.json` and the lockfile is reported as warnings, not errors.
Opening the generated HTML makes no network requests. See
[SECURITY.md](https://github.com/yamoto95/pubgrub-ts/blob/main/SECURITY.md) for details.

Exit codes for `map`: `0` written (or printed with `--json`), `1` the lockfile is
missing, unsupported or unparseable, or another error (such as an unreadable
`.npmrc`; the message goes to stderr), `2` bad usage (e.g. `--offline` with
`--icons`, a `--cwd` that does not exist, or registry settings it cannot
understand — `--offline` still works then). When `registry.npmjs.org` cannot be
reached, `map` still exits `0`: each affected direct dependency — the one that
could not be fetched, and any whose answer depends on it — gets the note
"The registry could not be reached for <pkg>".

## Programmatic API

The same logic, minus the CLI shell. You inject a `fetcher`, so it stays testable
and offline-friendly (the CLI's default fetcher calls `registry.npmjs.org`).

```ts
import { check, type Fetcher, RegistryUnreachableError } from "pubgrub-ts-workspace";
// `map({ rootDir, fetcher?, offline?, icons?, homeDir?, env?, platform?, onProgress? })`
// (`fetcher` is required unless `offline: true`) and `renderHtml(model, locale)` are
// exported too.

// Return null only for "no such package" (404); throw for anything else, so an outage
// is not read as a missing package.
const fetcher: Fetcher = async (pkg) => {
  const res = await fetch(`https://registry.npmjs.org/${pkg.replace("/", "%2F")}`, {
    headers: { accept: "application/vnd.npm.install-v1+json" },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new RegistryUnreachableError(pkg, `HTTP ${res.status}`);
  return { versions: (await res.json()).versions ?? {} };
};

const outcome = await check({ rootDir: process.cwd(), fetcher, locale: "en" });
if (outcome.ok) {
  for (const [name, version] of outcome.solution) console.log(name, version);
} else {
  // reason: "no-solution" | "no-packages" | "invalid-workspace"
  console.error(outcome.reason, outcome.explanation);
}
// Names whose registry is not registry.npmjs.org: never passed to `fetcher`, left out.
console.log(outcome.unchecked);
// "<name> (<spec>)" of dependencies whose spec is not a semver range: left out.
console.log(outcome.skipped);
// The default registry when it is not registry.npmjs.org, else null.
console.log(outcome.nonNpmjsDefaultRegistry);
```

Registry settings are read from `homeDir` (default `os.homedir()`), `env`
(default `process.env`) and `platform` (default `process.platform`), which all
commands accept as options.

Also exported: `plan(opts, "pkg@range")` (its outcome, success or failure, also
lists in `overridden` the workspace packages whose declared range it replaced) and
`explain(opts, "pkg")`;
`RegistryProvider` (a `DependencyProvider` backed by your `fetcher`, with
caching); `discoverWorkspace(rootDir)`; `WorkspaceProvider` (overlays local
workspace packages on top of the registry); and `InputError`, thrown for input
that cannot be used as given (a missing directory, an unsupported workspace
pattern, a `plan` target without a valid range).

## License

[MIT](./LICENSE) © yamoto95
