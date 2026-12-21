import type { VersionSet } from "./version-set.js";

export type Relation = "satisfied" | "contradicted" | "inconclusive";

/**
 * A statement about a single package: it is selected from `set` (positive) or
 * it is not selected from `set` — possibly unselected entirely — (negative).
 */
export class Term<V, S extends VersionSet<V, S>> {
  private constructor(
    readonly positive: boolean,
    readonly set: S,
  ) {}

  static positive<V, S extends VersionSet<V, S>>(set: S): Term<V, S> {
    return new Term(true, set);
  }

  static negative<V, S extends VersionSet<V, S>>(set: S): Term<V, S> {
    return new Term(false, set);
  }

  /** The set of versions for which this term is true (negatives use the complement). */
  private asSet(): S {
    return this.positive ? this.set : this.set.complement();
  }

  negate(): Term<V, S> {
    return new Term(!this.positive, this.set);
  }

  /** Conjunction of two terms (see the sign table in docs §5). */
  intersect(other: Term<V, S>): Term<V, S> {
    if (this.positive && other.positive) return Term.positive(this.set.intersect(other.set));
    if (this.positive && !other.positive) return Term.positive(this.set.difference(other.set));
    if (!this.positive && other.positive) return Term.positive(other.set.difference(this.set));
    return Term.negative(this.set.union(other.set));
  }

  /**
   * How this term (treated as the accumulated knowledge) relates to `other`:
   * `satisfied` if it implies `other`, `contradicted` if it implies `not other`,
   * `inconclusive` otherwise.
   */
  relationTo(other: Term<V, S>): Relation {
    const a = this.asSet();
    const b = other.asSet();
    if (a.subsetOf(b)) return "satisfied";
    if (!a.intersects(b)) return "contradicted";
    return "inconclusive";
  }

  satisfies(other: Term<V, S>): boolean {
    return this.relationTo(other) === "satisfied";
  }

  equals(other: Term<V, S>): boolean {
    return this.positive === other.positive && this.set.equals(other.set);
  }

  toString(): string {
    return this.positive ? this.set.toString() : `not ${this.set.toString()}`;
  }
}
