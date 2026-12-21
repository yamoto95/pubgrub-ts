import { Term } from "./term.js";
import type { VersionSet } from "./version-set.js";

/** Where an incompatibility came from: an external fact, or a derived conflict. */
export type IncompatibilityKind<V, S extends VersionSet<V, S>> =
  | { type: "dependency"; depender: string; dependency: string }
  | { type: "noVersions"; package: string }
  | { type: "unavailable"; package: string }
  | { type: "derived"; cause1: Incompatibility<V, S>; cause2: Incompatibility<V, S> };

/** How an incompatibility relates to the current partial solution. */
export type SolutionRelation<V, S extends VersionSet<V, S>> =
  | { type: "satisfied" }
  | { type: "contradicted" }
  | { type: "inconclusive" }
  | { type: "almostSatisfied"; package: string; term: Term<V, S> };

/** A set of terms that may not all be true at once (a "nogood"). */
export class Incompatibility<V, S extends VersionSet<V, S>> {
  private constructor(
    readonly terms: ReadonlyMap<string, Term<V, S>>,
    readonly kind: IncompatibilityKind<V, S>,
  ) {}

  /** Build from term entries, merging same-package terms by intersection. */
  static fromTerms<V, S extends VersionSet<V, S>>(
    entries: Iterable<readonly [string, Term<V, S>]>,
    kind: IncompatibilityKind<V, S>,
  ): Incompatibility<V, S> {
    const merged = new Map<string, Term<V, S>>();
    for (const [pkg, term] of entries) {
      const existing = merged.get(pkg);
      merged.set(pkg, existing ? existing.intersect(term) : term);
    }
    return new Incompatibility(merged, kind);
  }

  /** "`depender` ∈ dependerSet depends on `dependency` ∈ dependencySet". */
  static dependency<V, S extends VersionSet<V, S>>(
    depender: string,
    dependerSet: S,
    dependency: string,
    dependencySet: S,
  ): Incompatibility<V, S> {
    return new Incompatibility(
      new Map([
        [depender, Term.positive(dependerSet)],
        [dependency, Term.negative(dependencySet)],
      ]),
      { type: "dependency", depender, dependency },
    );
  }

  /**
   * The root's dependency on `dependency ∈ dependencySet`. The root's own term is
   * always true, so it is omitted, leaving a single negative term.
   */
  static rootDependency<V, S extends VersionSet<V, S>>(
    rootName: string,
    dependency: string,
    dependencySet: S,
  ): Incompatibility<V, S> {
    return new Incompatibility(new Map([[dependency, Term.negative(dependencySet)]]), {
      type: "dependency",
      depender: rootName,
      dependency,
    });
  }

  static noVersions<V, S extends VersionSet<V, S>>(pkg: string, set: S): Incompatibility<V, S> {
    return new Incompatibility(new Map([[pkg, Term.positive(set)]]), {
      type: "noVersions",
      package: pkg,
    });
  }

  static unavailable<V, S extends VersionSet<V, S>>(pkg: string, set: S): Incompatibility<V, S> {
    return new Incompatibility(new Map([[pkg, Term.positive(set)]]), {
      type: "unavailable",
      package: pkg,
    });
  }

  /** A derived incompatibility produced by conflict resolution from two causes. */
  static derived<V, S extends VersionSet<V, S>>(
    terms: ReadonlyMap<string, Term<V, S>>,
    cause1: Incompatibility<V, S>,
    cause2: Incompatibility<V, S>,
  ): Incompatibility<V, S> {
    return new Incompatibility(terms, { type: "derived", cause1, cause2 });
  }

  /**
   * Classify this incompatibility against the partial solution. `get` returns
   * the accumulated term for a package, or `null` if it has no assignment yet.
   */
  relation(get: (pkg: string) => Term<V, S> | null): SolutionRelation<V, S> {
    let unsatisfied: { package: string; term: Term<V, S> } | null = null;
    for (const [pkg, term] of this.terms) {
      const acc = get(pkg);
      if (acc === null) {
        if (unsatisfied !== null) return { type: "inconclusive" };
        unsatisfied = { package: pkg, term };
        continue;
      }
      const rel = acc.relationTo(term);
      if (rel === "satisfied") continue;
      if (rel === "contradicted") return { type: "contradicted" };
      if (unsatisfied !== null) return { type: "inconclusive" };
      unsatisfied = { package: pkg, term };
    }
    if (unsatisfied === null) return { type: "satisfied" };
    return { type: "almostSatisfied", package: unsatisfied.package, term: unsatisfied.term };
  }

  toString(): string {
    const parts = [...this.terms.entries()].map(([pkg, t]) => `${pkg} ${t.toString()}`);
    return `{${parts.join(", ")}}`;
  }
}
