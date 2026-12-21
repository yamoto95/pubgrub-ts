import os from "node:os";
import { solve } from "pubgrub-ts";
import { format, parse, parseRange, type SemVer, type SemverSet } from "pubgrub-ts-semver";
import { discoverWorkspace } from "./discover.js";
import { InputError } from "./errors.js";
import { isPublicNpm, NPMJS, readRegistryConfig } from "./map/npmrc.js";
import { privateFilter } from "./private-filter.js";
import { type Fetcher, RegistryProvider } from "./registry-provider.js";
import { WorkspaceProvider } from "./workspace-provider.js";

export interface CommandOptions {
  rootDir: string;
  fetcher: Fetcher;
  locale?: "en" | "ja";
  /** Defaults to `os.homedir()`; used to find the user `.npmrc` and pnpm's config directory. */
  homeDir?: string;
  /** Defaults to `process.env`; read for `npm_config_*` / `pnpm_config_*` registry settings. */
  env?: Record<string, string | undefined>;
  /** Defaults to `process.platform`; decides where pnpm's config directory is. */
  platform?: NodeJS.Platform;
}

/** What every outcome reports about the parts of the workspace that were not checked. */
export interface NotChecked {
  /**
   * Dependency names left out of the solve because their registry is not registry.npmjs.org
   * (sorted, unique). They were never sent anywhere.
   */
  unchecked: string[];
  /**
   * Workspace-package dependencies left out of the solve because their spec is not a semver
   * range (`catalog:`, `npm:` aliases, git / `file:` / `link:` specs, URLs, dist-tags), as
   * `<name> (<spec>)`, sorted and unique. Nothing is fetched for them.
   */
  skipped: string[];
  /**
   * The default registry when it is not registry.npmjs.org (so every unscoped name is
   * withheld), else `null`.
   */
  nonNpmjsDefaultRegistry: string | null;
}

/**
 * Why a command failed: `no-solution` (the solver found a conflict), `no-packages` (discovery
 * found no workspace package) or `invalid-workspace` (a `workspace:` dependency names a package
 * that is not in the workspace).
 */
export type FailureReason = "no-solution" | "no-packages" | "invalid-workspace";

type Failure = NotChecked & { ok: false; reason: FailureReason; explanation: string };

export type CheckOutcome =
  | (NotChecked & { ok: true; workspacePackages: string[]; solution: Map<string, string> })
  | Failure;

/** `overridden`: workspace packages whose declared range of the target was replaced (sorted). */
export type PlanOutcome = CheckOutcome & { overridden: string[] };

export type ExplainOutcome = (NotChecked & { ok: true; message: string }) | Failure;

interface Setup {
  workspaceNames: string[];
  /** Workspace packages and their parsed dependencies; `plan` rewrites `deps` before solving. */
  workspace: Map<string, { version: SemVer; deps: Map<string, SemverSet> }>;
  requirers: Map<string, string[]>;
  rootDeps: Map<string, SemverSet>;
  provider: WorkspaceProvider;
  /** Whether a name is held back from the registry (not public npm, not a workspace package). */
  isWithheld: (name: string) => boolean;
  /** Withheld names left out of the solve: dropped edges, or a withheld `plan` target. */
  dropped: Set<string>;
  /** Withheld names so far: dropped edges plus whatever the filtered fetcher held back. */
  unchecked: () => string[];
  /** `<name> (<spec>)` of dependencies whose spec is not a semver range (sorted, unique). */
  skipped: string[];
  nonNpmjsDefaultRegistry: string | null;
  /** `workspace:` dependencies on a name that is not a workspace package (pnpm errors too). */
  problems: string[];
}

/** Discover and prepare the solve; `null` when discovery found no workspace package. */
async function setup(opts: CommandOptions): Promise<Setup | null> {
  const info = await discoverWorkspace(opts.rootDir);
  if (info.packages.length === 0) return null;
  const config = await readRegistryConfig(
    opts.rootDir,
    opts.homeDir ?? os.homedir(),
    opts.env ?? process.env,
    opts.platform ?? process.platform,
  );
  const local = new Map(info.packages.map((p) => [p.name, p.version]));
  const isWorkspace = (name: string): boolean => local.has(name);
  const isWithheld = (name: string): boolean => !isWorkspace(name) && !isPublicNpm(name, config);
  const filter = privateFilter(opts.fetcher, config, isWorkspace);
  const dropped = new Set<string>();
  const workspace = new Map<string, { version: SemVer; deps: Map<string, SemverSet> }>();
  const rootDeps = new Map<string, SemverSet>();
  const requirers = new Map<string, string[]>();
  const problems: string[] = [];
  const skipped = new Set<string>();

  for (const pkg of info.packages) {
    const version = parse(pkg.version); // discovery turns a missing or invalid version into 0.0.0
    const deps = new Map<string, SemverSet>();
    for (const [dep, spec] of Object.entries(pkg.dependencies)) {
      if (spec.startsWith("workspace:") && !isWorkspace(dep)) {
        problems.push(
          `${pkg.name} depends on ${dep} (${spec}), but ${dep} is not a workspace package`,
        );
        continue;
      }
      const set = parseDepSpec(spec, local.get(dep));
      if (set === null) {
        skipped.add(`${dep} (${spec})`);
      } else if (isWithheld(dep)) {
        dropped.add(dep);
      } else {
        deps.set(dep, set);
        requirers.set(dep, [...(requirers.get(dep) ?? []), pkg.name]);
      }
    }
    workspace.set(pkg.name, { version, deps });
    rootDeps.set(pkg.name, parseRange(`=${pkg.version}`));
  }

  return {
    workspaceNames: [...workspace.keys()],
    workspace,
    requirers,
    rootDeps,
    provider: new WorkspaceProvider(workspace, new RegistryProvider(filter.fetcher)),
    isWithheld,
    dropped,
    unchecked: () => [...new Set([...dropped, ...filter.unchecked()])].sort(),
    skipped: [...skipped].sort(),
    nonNpmjsDefaultRegistry: config.defaultRegistry === NPMJS ? null : config.defaultRegistry,
    problems,
  };
}

function notChecked(s: Setup): NotChecked {
  return {
    unchecked: s.unchecked(),
    skipped: s.skipped,
    nonNpmjsDefaultRegistry: s.nonNpmjsDefaultRegistry,
  };
}

function noPackages(rootDir: string): Failure {
  return {
    ok: false,
    reason: "no-packages",
    explanation: `no workspace packages found under ${rootDir}`,
    unchecked: [],
    skipped: [],
    nonNpmjsDefaultRegistry: null,
  };
}

/** `workspace:` specs that name no workspace package fail before solving. */
function problemsFailure(s: Setup): Failure | null {
  if (s.problems.length === 0) return null;
  return {
    ok: false,
    reason: "invalid-workspace",
    explanation: s.problems.join("\n"),
    ...notChecked(s),
  };
}

/** Resolve the whole workspace; report a conflict if one exists. */
export async function check(opts: CommandOptions): Promise<CheckOutcome> {
  const s = await setup(opts);
  if (s === null) return noPackages(opts.rootDir);
  return problemsFailure(s) ?? resolveAndReport(s, s.rootDeps, opts.locale);
}

/**
 * What-if: re-resolve with `pkg@range` without installing. The range replaces the one every
 * workspace package declares for `pkg`; if none declares it, it is added as a root
 * constraint. A workspace package as the target is pinned to the range instead.
 * Throws {@link InputError} when `target` has no `@range` or the range is invalid.
 */
export async function plan(opts: CommandOptions, target: string): Promise<PlanOutcome> {
  const [pkg, range] = parseTarget(target);
  let set: SemverSet;
  try {
    set = parseRange(range);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new InputError(`plan: invalid range in "${target}": ${reason}`);
  }
  const s = await setup(opts);
  if (s === null) return { ...noPackages(opts.rootDir), overridden: [] };
  const failure = problemsFailure(s);
  if (failure !== null) return { ...failure, overridden: [] };
  const rootDeps = new Map(s.rootDeps);
  const overridden: string[] = [];
  const declaredBy = s.requirers.get(pkg) ?? [];
  if (s.isWithheld(pkg)) {
    s.dropped.add(pkg); // R2: a withheld target is left out of the solve like any withheld edge
  } else if (s.workspace.has(pkg) || declaredBy.length === 0) {
    rootDeps.set(pkg, set);
  } else {
    for (const name of declaredBy) s.workspace.get(name)?.deps.set(pkg, set);
    overridden.push(...[...declaredBy].sort());
  }
  const outcome = await resolveAndReport(s, rootDeps, opts.locale);
  return { ...outcome, overridden };
}

async function resolveAndReport(
  s: Setup,
  rootDeps: ReadonlyMap<string, SemverSet>,
  locale: "en" | "ja" | undefined,
): Promise<CheckOutcome> {
  const result = await solve({ rootDeps, provider: s.provider, locale: locale ?? "en" });
  if (!result.ok) {
    return { ok: false, reason: "no-solution", explanation: result.explanation, ...notChecked(s) };
  }
  return {
    ok: true,
    workspacePackages: s.workspaceNames,
    solution: new Map([...result.solution].map(([k, v]) => [k, format(v)])),
    ...notChecked(s),
  };
}

/** Explain what version a package resolves to and who requires it. */
export async function explain(opts: CommandOptions, pkg: string): Promise<ExplainOutcome> {
  const s = await setup(opts);
  if (s === null) return noPackages(opts.rootDir);
  const failure = problemsFailure(s);
  if (failure !== null) return failure;
  const { requirers, rootDeps, provider } = s;
  const result = await solve({ rootDeps, provider, locale: opts.locale ?? "en" });
  if (!result.ok) {
    return { ok: false, reason: "no-solution", explanation: result.explanation, ...notChecked(s) };
  }
  const version = result.solution.get(pkg);
  if (version === undefined) {
    return { ok: true, message: `${pkg} is not part of the solution.`, ...notChecked(s) };
  }
  const by = requirers.get(pkg) ?? [];
  const suffix =
    by.length > 0
      ? ` required by: ${by.join(", ")}`
      : s.workspace.has(pkg)
        ? " (a workspace package)"
        : " (not declared directly by a workspace package)";
  return { ok: true, message: `${pkg} resolves to ${format(version)}.${suffix}`, ...notChecked(s) };
}

/**
 * A dependency spec as a range; null for specs that are not semver ranges (`catalog:`, `npm:`,
 * git / `file:` / `link:`, URLs, dist-tags), which the caller reports as skipped.
 * `workspace:^` / `workspace:~` mean `^` / `~` of the local package's version (as in pnpm).
 */
function parseDepSpec(spec: string, localVersion: string | undefined): SemverSet | null {
  let s = spec;
  if (s.startsWith("workspace:")) {
    s = s.slice("workspace:".length);
    if (s === "^" || s === "~")
      return localVersion === undefined ? null : parseRange(s + localVersion);
  }
  if (s === "" || s === "*") return parseRange("*");
  if (s.includes(":")) return null; // catalog:/npm:/file:/git:/... are not resolved
  try {
    return parseRange(s);
  } catch {
    return null;
  }
}

/** Split "pkg@range" (handles scoped names); a missing or empty range is an error. */
function parseTarget(target: string): [string, string] {
  const at = target.lastIndexOf("@");
  if (at <= 0 || at === target.length - 1) {
    throw new InputError(`plan needs <pkg>@<range>, got "${target}"`);
  }
  return [target.slice(0, at), target.slice(at + 1)];
}
