/**
 * A set of versions over a totally-ordered version type `V`, closed under the
 * boolean operations the solver needs.
 *
 * The self-type parameter `S` (F-bounded polymorphism) keeps concrete
 * implementations self-returning without the soundness pitfalls of `this`
 * return types, so the solver can stay generic over the set representation.
 *
 * @example
 * class SemverSet implements VersionSet<SemVer, SemverSet> { ... }
 */
export interface VersionSet<V, S extends VersionSet<V, S>> {
  readonly isEmpty: boolean;
  contains(version: V): boolean;
  intersect(other: S): S;
  union(other: S): S;
  complement(): S;
  difference(other: S): S;
  /** Whether this set is contained in `other` (the "satisfies" check). */
  subsetOf(other: S): boolean;
  /** Whether this set shares any version with `other` (not disjoint). */
  intersects(other: S): boolean;
  equals(other: S): boolean;
  /** A set containing only `version` (minted from this instance's ordering). */
  singleton(version: V): S;
  /** The set of all versions. */
  full(): S;
  toString(): string;
}
