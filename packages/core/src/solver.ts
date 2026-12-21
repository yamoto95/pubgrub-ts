import { Incompatibility } from "./incompatibility.js";
import { type Assignment, PartialSolution } from "./partial-solution.js";
import type { DependencyProvider } from "./provider.js";
import { formatDerivation } from "./report.js";
import { Term } from "./term.js";
import type { VersionSet } from "./version-set.js";

/** Thrown when a provider method throws; carries the package for context. */
export class ProviderError extends Error {
  constructor(
    readonly pkg: string,
    override readonly cause: unknown,
  ) {
    super(`dependency provider failed for "${pkg}": ${String(cause)}`);
    this.name = "ProviderError";
  }
}

export interface SolveOptions<V, S extends VersionSet<V, S>> {
  rootDeps: ReadonlyMap<string, S>;
  provider: DependencyProvider<V, S>;
  rootName?: string;
  signal?: AbortSignal;
  /** Locale for the failure explanation (default "en"). */
  locale?: "en" | "ja";
  /** Called for each assignment as it is added (for tracing/tests). */
  onAssignment?: (assignment: Assignment<V, S>) => void;
}

export type SolveResult<V, S extends VersionSet<V, S>> =
  | { ok: true; solution: ReadonlyMap<string, V> }
  | { ok: false; rootCause: Incompatibility<V, S>; explanation: string };

/**
 * Run PubGrub version solving. Returns a solution, or a root-cause
 * incompatibility when none exists. Throws only on provider errors or abort.
 */
export async function solve<V, S extends VersionSet<V, S>>(
  opts: SolveOptions<V, S>,
): Promise<SolveResult<V, S>> {
  const { rootDeps, provider, signal } = opts;
  const rootName = opts.rootName ?? "root";
  const byPackage = new Map<string, Incompatibility<V, S>[]>();
  const partial = new PartialSolution<V, S>();

  // Local so it can close over V/S for a typed rootCause.
  class SolveFailure {
    constructor(readonly rootCause: Incompatibility<V, S>) {}
  }

  for (const [dep, set] of rootDeps) {
    addIncompatibility(Incompatibility.rootDependency(rootName, dep, set));
  }
  let changed = new Set<string>(rootDeps.keys());

  try {
    for (;;) {
      signal?.throwIfAborted();
      unitPropagation(changed);
      const next = await decisionMaking();
      if (next === null) return { ok: true, solution: partial.toSolution() };
      changed = new Set([next]);
    }
  } catch (e) {
    if (e instanceof SolveFailure) {
      return {
        ok: false,
        rootCause: e.rootCause,
        explanation: formatDerivation(e.rootCause, { locale: opts.locale ?? "en" }),
      };
    }
    throw e;
  }

  function recordLast(): void {
    const list = partial.assignmentList;
    const last = list[list.length - 1];
    if (last) opts.onAssignment?.(last);
  }

  // Index incompatibilities by the packages they mention so propagation can
  // look up only the relevant ones (O(matches)) instead of scanning all of them.
  function addIncompatibility(inc: Incompatibility<V, S>): void {
    for (const pkg of inc.terms.keys()) {
      const list = byPackage.get(pkg);
      if (list) list.push(inc);
      else byPackage.set(pkg, [inc]);
    }
  }

  function unitPropagation(seed: Set<string>): void {
    const work = new Set(seed);
    while (work.size > 0) {
      const pkg = takeOne(work);
      // Newest incompatibilities first: resolution produces more general ones later.
      const relevant = byPackage.get(pkg) ?? [];
      for (let i = relevant.length - 1; i >= 0; i--) {
        const inc = relevant[i];
        if (!inc) continue;
        const rel = inc.relation((p) => partial.termFor(p));
        if (rel.type === "satisfied") {
          const learned = conflictResolution(inc);
          const after = learned.relation((p) => partial.termFor(p));
          if (after.type !== "almostSatisfied") {
            throw new Error("expected an almost-satisfied incompatibility after resolution");
          }
          partial.addDerivation(after.package, after.term.negate(), learned);
          recordLast();
          work.clear();
          work.add(after.package);
          break; // restart propagation from the new derivation
        }
        if (rel.type === "almostSatisfied") {
          partial.addDerivation(rel.package, rel.term.negate(), inc);
          recordLast();
          work.add(rel.package);
        }
      }
    }
  }

  function conflictResolution(incompatibility: Incompatibility<V, S>): Incompatibility<V, S> {
    let inc = incompatibility;
    for (;;) {
      if (inc.terms.size === 0) throw new SolveFailure(inc); // reached the root: no solution
      const { assignment: satisfier, index } = partial.satisfier(inc);
      const term = inc.terms.get(satisfier.package);
      if (!term) throw new Error("satisfier package has no term in the incompatibility");
      const previousLevel = partial.previousSatisfierLevel(inc, index);

      if (satisfier.kind === "decision" || previousLevel !== satisfier.level) {
        if (inc !== incompatibility) addIncompatibility(inc); // learn the root cause
        partial.backtrack(previousLevel);
        return inc; // guaranteed almost-satisfied after backtracking
      }

      // A decision would have taken the branch above, so the satisfier is a derivation.
      if (satisfier.kind !== "derivation") throw new Error("unreachable");
      const cause = satisfier.cause;

      const prior = new Map<string, Term<V, S>>();
      for (const [p, t] of inc.terms) {
        if (p !== satisfier.package) prior.set(p, t);
      }
      for (const [p, t] of cause.terms) {
        if (p === satisfier.package) continue;
        const existing = prior.get(p);
        prior.set(p, existing ? existing.intersect(t) : t);
      }
      // Partial satisfier: add not(satisfier \ term) for the satisfier's package.
      if (satisfier.term.relationTo(term) !== "satisfied") {
        const correction = satisfier.term.intersect(term.negate()).negate();
        const existing = prior.get(satisfier.package);
        prior.set(satisfier.package, existing ? existing.intersect(correction) : correction);
      }
      inc = Incompatibility.derived(prior, inc, cause);
    }
  }

  async function decisionMaking(): Promise<string | null> {
    const candidates = partial.positiveUndecided();
    if (candidates.length === 0) return null;
    const pkg = await pickPackage(candidates);
    const term = partial.termFor(pkg);
    if (!term) return null;
    const set = term.set;

    let version: V | null;
    try {
      version = await provider.chooseVersion(pkg, set);
    } catch (e) {
      throw new ProviderError(pkg, e);
    }
    if (version === null) {
      addIncompatibility(Incompatibility.noVersions(pkg, set));
      return pkg;
    }

    const versionSet = set.singleton(version);
    let deps: ReadonlyMap<string, S> | { unavailable: string };
    try {
      deps = await provider.dependencies(pkg, version);
    } catch (e) {
      throw new ProviderError(pkg, e);
    }
    if ("unavailable" in deps) {
      addIncompatibility(Incompatibility.unavailable(pkg, versionSet));
      return pkg;
    }

    const added: Incompatibility<V, S>[] = [];
    for (const [depName, depSet] of deps) {
      const inc = Incompatibility.dependency(pkg, versionSet, depName, depSet);
      addIncompatibility(inc);
      added.push(inc);
    }

    // Don't decide if it would immediately satisfy a new dependency incompatibility;
    // let the next propagation derive the exclusion instead.
    const simulate = (p: string): Term<V, S> | null =>
      p === pkg ? Term.positive<V, S>(versionSet) : partial.termFor(p);
    const wouldConflict = added.some((inc) => inc.relation(simulate).type === "satisfied");
    if (!wouldConflict) {
      partial.addDecision(pkg, version, versionSet);
      recordLast();
    }
    return pkg;
  }

  async function pickPackage(candidates: string[]): Promise<string> {
    let best = candidates[0] as string;
    let bestPriority = Number.NEGATIVE_INFINITY;
    for (const c of candidates) {
      const term = partial.termFor(c);
      if (!term) continue;
      let priority = 0;
      if (provider.prioritize) {
        try {
          priority = await provider.prioritize(c, term.set);
        } catch (e) {
          throw new ProviderError(c, e);
        }
      }
      if (priority > bestPriority) {
        bestPriority = priority;
        best = c;
      }
    }
    return best;
  }
}

function takeOne<T>(set: Set<T>): T {
  const value = set.values().next().value as T;
  set.delete(value);
  return value;
}
