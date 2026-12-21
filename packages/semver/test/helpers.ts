import { OfflineProvider } from "pubgrub-ts";
import { compare, parse, parseRange, type SemVer, type SemverSet } from "../src/index.js";

export type Entry = { version: SemVer; deps: ReadonlyMap<string, SemverSet> };

/** Build a registry from a plain spec: pkg -> version -> (dep -> range). */
export function registry(
  spec: Record<string, Record<string, Record<string, string>>>,
): Map<string, Entry[]> {
  const m = new Map<string, Entry[]>();
  for (const [pkg, versions] of Object.entries(spec)) {
    const entries = Object.entries(versions).map(([v, deps]) => ({
      version: parse(v),
      deps: new Map(Object.entries(deps).map(([d, range]) => [d, parseRange(range)])),
    }));
    m.set(pkg, entries);
  }
  return m;
}

export function makeProvider(
  spec: Record<string, Record<string, Record<string, string>>>,
): OfflineProvider<SemVer, SemverSet> {
  return new OfflineProvider(registry(spec), compare);
}

export const rootDeps = (deps: Record<string, string>): Map<string, SemverSet> =>
  new Map(Object.entries(deps).map(([d, range]) => [d, parseRange(range)]));

/** Whether a solution actually satisfies the root deps and every selected version's deps. */
export function verifySolution(
  reg: ReadonlyMap<string, Entry[]>,
  roots: ReadonlyMap<string, SemverSet>,
  solution: ReadonlyMap<string, SemVer>,
): boolean {
  for (const [dep, range] of roots) {
    const v = solution.get(dep);
    if (v === undefined || !range.contains(v)) return false;
  }
  for (const [pkg, version] of solution) {
    const entry = reg.get(pkg)?.find((e) => compare(e.version, version) === 0);
    if (!entry) return false;
    for (const [dep, range] of entry.deps) {
      const dv = solution.get(dep);
      if (dv === undefined || !range.contains(dv)) return false;
    }
  }
  return true;
}

/** Exhaustive oracle: is there any assignment satisfying all constraints? */
export function bruteForceSolvable(
  reg: ReadonlyMap<string, Entry[]>,
  roots: ReadonlyMap<string, SemverSet>,
): boolean {
  const pkgs = [...reg.keys()];
  const options = pkgs.map((p) => [undefined, ...(reg.get(p) ?? []).map((e) => e.version)]);

  const check = (assign: Map<string, SemVer | undefined>): boolean => {
    for (const [dep, range] of roots) {
      const v = assign.get(dep);
      if (v === undefined || !range.contains(v)) return false;
    }
    for (const [pkg, version] of assign) {
      if (version === undefined) continue;
      const entry = reg.get(pkg)?.find((e) => compare(e.version, version) === 0);
      if (!entry) continue;
      for (const [dep, range] of entry.deps) {
        const dv = assign.get(dep);
        if (dv === undefined || !range.contains(dv)) return false;
      }
    }
    return true;
  };

  const assign = new Map<string, SemVer | undefined>();
  const rec = (i: number): boolean => {
    if (i === pkgs.length) return check(assign);
    const name = pkgs[i];
    const opts = options[i];
    if (name === undefined || opts === undefined) return rec(i + 1);
    for (const opt of opts) {
      assign.set(name, opt);
      if (rec(i + 1)) return true;
    }
    assign.delete(name);
    return false;
  };
  return rec(0);
}
