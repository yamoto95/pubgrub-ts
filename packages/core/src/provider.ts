import type { VersionSet } from "./version-set.js";

/** Returned by `dependencies` when a version's metadata can't be retrieved. */
export type Unavailable = { unavailable: string };

/** A version's dependencies: package name → allowed version set. */
export type Dependencies<S> = ReadonlyMap<string, S>;

/**
 * The solver's window onto the package universe. All three methods may be async;
 * the solver awaits them only during decision making.
 */
export interface DependencyProvider<V, S extends VersionSet<V, S>> {
  /** Pick a version of `pkg` within `set` (usually the highest), or null if none. */
  chooseVersion(pkg: string, set: S): V | null | Promise<V | null>;
  /** The dependencies of a concrete version, or `Unavailable` (a non-fatal fact). */
  dependencies(
    pkg: string,
    version: V,
  ): Dependencies<S> | Unavailable | Promise<Dependencies<S> | Unavailable>;
  /** Decision priority for `pkg` (higher decides first). Default: fewest candidates. */
  prioritize?(pkg: string, set: S): number | Promise<number>;
}
