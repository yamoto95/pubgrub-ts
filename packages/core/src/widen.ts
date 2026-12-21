import type { VersionSet } from "./version-set.js";

/** A run of package versions that share the same dependency map. */
export interface DependencyGroup<V, S extends VersionSet<V, S>> {
  dependers: S;
  deps: ReadonlyMap<string, S>;
}

/**
 * Collapse consecutive versions with identical dependency maps into single
 * groups, reducing the number of incompatibilities the solver must reason about.
 *
 * `versions` must be in ascending order. `toSet` mints a singleton set for a
 * version. The depender set of each group is the union of its versions'
 * singletons (a correct, if unwidened, representation).
 */
export function widenDependencies<V, S extends VersionSet<V, S>>(
  versions: readonly V[],
  depsOf: (v: V) => ReadonlyMap<string, S>,
  toSet: (v: V) => S,
): DependencyGroup<V, S>[] {
  const groups: DependencyGroup<V, S>[] = [];
  let i = 0;
  while (i < versions.length) {
    const first = versions[i];
    if (first === undefined) break;
    const deps = depsOf(first);
    let j = i;
    while (j + 1 < versions.length) {
      const next = versions[j + 1];
      if (next === undefined || !depsEqual(deps, depsOf(next))) break;
      j++;
    }
    let dependers = toSet(first);
    for (let k = i + 1; k <= j; k++) {
      const vk = versions[k];
      if (vk !== undefined) dependers = dependers.union(toSet(vk));
    }
    groups.push({ dependers, deps });
    i = j + 1;
  }
  return groups;
}

function depsEqual<V, S extends VersionSet<V, S>>(
  a: ReadonlyMap<string, S>,
  b: ReadonlyMap<string, S>,
): boolean {
  if (a.size !== b.size) return false;
  for (const [k, va] of a) {
    const vb = b.get(k);
    if (vb === undefined || !va.equals(vb)) return false;
  }
  return true;
}
