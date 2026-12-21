import type { DependencyProvider, Unavailable } from "pubgrub-ts";
import { compare, type SemVer, type SemverSet } from "pubgrub-ts-semver";

/** A workspace package pinned to its on-disk version. */
export interface WorkspaceEntry {
  version: SemVer;
  deps: ReadonlyMap<string, SemverSet>;
}

/**
 * Overlays workspace packages (each pinned to a single on-disk version) on top
 * of a registry provider for everything else.
 */
export class WorkspaceProvider implements DependencyProvider<SemVer, SemverSet> {
  constructor(
    private readonly workspace: ReadonlyMap<string, WorkspaceEntry>,
    private readonly registry: DependencyProvider<SemVer, SemverSet>,
  ) {}

  async chooseVersion(pkg: string, set: SemverSet): Promise<SemVer | null> {
    const ws = this.workspace.get(pkg);
    if (ws) return set.contains(ws.version) ? ws.version : null;
    return this.registry.chooseVersion(pkg, set);
  }

  async dependencies(
    pkg: string,
    version: SemVer,
  ): Promise<ReadonlyMap<string, SemverSet> | Unavailable> {
    const ws = this.workspace.get(pkg);
    if (ws && compare(ws.version, version) === 0) return ws.deps;
    return this.registry.dependencies(pkg, version);
  }

  async prioritize(pkg: string, set: SemverSet): Promise<number> {
    if (this.workspace.has(pkg)) return Number.MAX_SAFE_INTEGER; // pinned: decide first
    return (await this.registry.prioritize?.(pkg, set)) ?? 0;
  }
}
