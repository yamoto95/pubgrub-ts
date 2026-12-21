import type { DependencyProvider, Unavailable } from "./provider.js";
import { countContained, highestContained } from "./provider-utils.js";
import type { VersionSet } from "./version-set.js";

/** A registered package version and its dependencies. */
export interface OfflineEntry<V, S extends VersionSet<V, S>> {
  version: V;
  deps: ReadonlyMap<string, S>;
}

/**
 * A fully in-memory provider for tests and small problems. All versions and
 * dependencies are registered up front.
 */
export class OfflineProvider<V, S extends VersionSet<V, S>> implements DependencyProvider<V, S> {
  constructor(
    private readonly registry: ReadonlyMap<string, ReadonlyArray<OfflineEntry<V, S>>>,
    private readonly cmp: (a: V, b: V) => number,
  ) {}

  chooseVersion(pkg: string, set: S): V | null {
    const entries = this.registry.get(pkg);
    return entries ? highestContained(entries, set, this.cmp) : null;
  }

  dependencies(pkg: string, version: V): ReadonlyMap<string, S> | Unavailable {
    const entry = this.registry.get(pkg)?.find((e) => this.cmp(e.version, version) === 0);
    return entry ? entry.deps : { unavailable: pkg };
  }

  prioritize(pkg: string, set: S): number {
    const entries = this.registry.get(pkg);
    return entries ? -countContained(entries, set) : 0; // fewer candidates → higher priority
  }
}
