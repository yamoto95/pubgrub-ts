import type { Incompatibility } from "./incompatibility.js";
import { Term } from "./term.js";
import type { VersionSet } from "./version-set.js";

/** One entry in the partial solution: a guessed decision or a forced derivation. */
export type Assignment<V, S extends VersionSet<V, S>> =
  | { kind: "decision"; package: string; version: V; term: Term<V, S>; level: number }
  | {
      kind: "derivation";
      package: string;
      term: Term<V, S>;
      cause: Incompatibility<V, S>;
      level: number;
    };

/**
 * The solver's evolving best guess: an ordered list of assignments, plus derived
 * indexes (decided versions and the accumulated term per package). Backtrackable.
 */
export class PartialSolution<V, S extends VersionSet<V, S>> {
  private assignments: Assignment<V, S>[] = [];
  private decisions = new Map<string, V>();
  private accumulated = new Map<string, Term<V, S>>();
  private level = 0;

  get decisionLevel(): number {
    return this.level;
  }

  get assignmentList(): readonly Assignment<V, S>[] {
    return this.assignments;
  }

  /** The intersection of all terms known for `pkg`, or null if none. */
  termFor(pkg: string): Term<V, S> | null {
    return this.accumulated.get(pkg) ?? null;
  }

  hasDecision(pkg: string): boolean {
    return this.decisions.has(pkg);
  }

  decidedVersion(pkg: string): V | undefined {
    return this.decisions.get(pkg);
  }

  addDecision(pkg: string, version: V, set: S): void {
    this.level++;
    const term = Term.positive<V, S>(set);
    this.assignments.push({ kind: "decision", package: pkg, version, term, level: this.level });
    this.decisions.set(pkg, version);
    this.mergeAccumulated(pkg, term);
  }

  addDerivation(pkg: string, term: Term<V, S>, cause: Incompatibility<V, S>): void {
    this.assignments.push({ kind: "derivation", package: pkg, term, cause, level: this.level });
    this.mergeAccumulated(pkg, term);
  }

  /** Packages with a positive accumulated term and no decision yet (decision candidates). */
  positiveUndecided(): string[] {
    const out: string[] = [];
    for (const [pkg, term] of this.accumulated) {
      if (term.positive && !this.decisions.has(pkg)) out.push(pkg);
    }
    return out;
  }

  /** Remove every assignment with a level greater than `level` and rebuild state. */
  backtrack(level: number): void {
    this.level = level;
    this.assignments = this.assignments.filter((a) => a.level <= level);
    this.decisions = new Map();
    this.accumulated = new Map();
    for (const a of this.assignments) {
      if (a.kind === "decision") this.decisions.set(a.package, a.version);
      this.mergeAccumulated(a.package, a.term);
    }
  }

  toSolution(): Map<string, V> {
    return new Map(this.decisions);
  }

  /** The earliest assignment at which `inc` becomes satisfied, with its index. */
  satisfier(inc: Incompatibility<V, S>): { assignment: Assignment<V, S>; index: number } {
    const acc = new Map<string, Term<V, S>>();
    for (let i = 0; i < this.assignments.length; i++) {
      const a = this.assignments[i];
      if (!a) continue;
      mergeTerm(acc, a.package, a.term);
      if (inc.relation((p) => acc.get(p) ?? null).type === "satisfied") {
        return { assignment: a, index: i };
      }
    }
    throw new Error("incompatibility is not satisfied by the partial solution");
  }

  /**
   * The decision level of the previous satisfier — the earliest assignment
   * before `satisfierIndex` such that the prefix up to it plus the satisfier
   * already satisfies `inc`. Returns level 0 (before any decision — the root
   * floor in this implementation's convention) if there is none.
   */
  previousSatisfierLevel(inc: Incompatibility<V, S>, satisfierIndex: number): number {
    const satisfier = this.assignments[satisfierIndex];
    if (!satisfier) return 0;
    const satisfiedWith = (base: Map<string, Term<V, S>>): boolean => {
      const merged = new Map(base);
      mergeTerm(merged, satisfier.package, satisfier.term);
      return inc.relation((p) => merged.get(p) ?? null).type === "satisfied";
    };
    if (satisfiedWith(new Map())) return 0; // the satisfier alone suffices
    const acc = new Map<string, Term<V, S>>();
    for (let i = 0; i < satisfierIndex; i++) {
      const a = this.assignments[i];
      if (!a) continue;
      mergeTerm(acc, a.package, a.term);
      if (satisfiedWith(acc)) return a.level;
    }
    return 0;
  }

  private mergeAccumulated(pkg: string, term: Term<V, S>): void {
    mergeTerm(this.accumulated, pkg, term);
  }
}

/** Merge `term` into `map[pkg]` by intersection (the accumulated-knowledge idiom). */
function mergeTerm<V, S extends VersionSet<V, S>>(
  map: Map<string, Term<V, S>>,
  pkg: string,
  term: Term<V, S>,
): void {
  const cur = map.get(pkg);
  map.set(pkg, cur ? cur.intersect(term) : term);
}
