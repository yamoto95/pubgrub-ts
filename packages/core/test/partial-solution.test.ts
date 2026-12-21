import { describe, expect, test } from "vitest";
import { Incompatibility } from "../src/incompatibility.js";
import { PartialSolution } from "../src/partial-solution.js";
import { Ranges } from "../src/ranges.js";
import { Term } from "../src/term.js";

const num = (a: number, b: number) => a - b;
const r = (lo: number, hi: number) => Ranges.between(num, lo, hi);
const single = (v: number) => Ranges.singleton(num, v);
const noV = (pkg: string) => Incompatibility.noVersions(pkg, r(0, 1));

describe("PartialSolution", () => {
  test("a derivation before any decision is at level 0", () => {
    const ps = new PartialSolution<number, Ranges<number>>();
    ps.addDerivation("foo", Term.positive(r(1, 10)), noV("foo"));
    expect(ps.decisionLevel).toBe(0);
    expect(ps.termFor("foo")?.equals(Term.positive(r(1, 10)))).toBe(true);
    expect(ps.hasDecision("foo")).toBe(false);
  });

  test("a decision raises the level and records the version", () => {
    const ps = new PartialSolution<number, Ranges<number>>();
    ps.addDerivation("foo", Term.positive(r(1, 10)), noV("foo"));
    ps.addDecision("foo", 5, single(5));
    expect(ps.decisionLevel).toBe(1);
    expect(ps.hasDecision("foo")).toBe(true);
    expect(ps.decidedVersion("foo")).toBe(5);
  });

  test("accumulated term intersects all terms for a package", () => {
    const ps = new PartialSolution<number, Ranges<number>>();
    ps.addDerivation("foo", Term.positive(r(1, 100)), noV("foo"));
    ps.addDerivation("foo", Term.negative(r(50, 100)), noV("foo"));
    // [1,100) ∩ ¬[50,100) = [1,50)
    expect(ps.termFor("foo")?.equals(Term.positive(r(1, 50)))).toBe(true);
  });

  test("positiveUndecided lists positive packages without a decision", () => {
    const ps = new PartialSolution<number, Ranges<number>>();
    ps.addDerivation("foo", Term.positive(r(1, 10)), noV("foo"));
    ps.addDerivation("bar", Term.negative(r(1, 10)), noV("bar"));
    expect(ps.positiveUndecided()).toContain("foo");
    expect(ps.positiveUndecided()).not.toContain("bar");
    ps.addDecision("foo", 5, single(5));
    expect(ps.positiveUndecided()).not.toContain("foo");
  });

  test("backtrack drops assignments above the level and rebuilds state", () => {
    const ps = new PartialSolution<number, Ranges<number>>();
    ps.addDerivation("foo", Term.positive(r(1, 10)), noV("foo")); // level 0
    ps.addDecision("foo", 5, single(5)); // level 1
    ps.addDerivation("bar", Term.positive(r(1, 10)), noV("bar")); // level 1
    ps.addDecision("bar", 3, single(3)); // level 2
    ps.backtrack(1);
    expect(ps.decisionLevel).toBe(1);
    expect(ps.hasDecision("bar")).toBe(false); // its decision was level 2
    expect(ps.hasDecision("foo")).toBe(true); // level 1 survives
    expect(ps.termFor("bar")?.equals(Term.positive(r(1, 10)))).toBe(true); // its derivation was level 1
  });

  test("toSolution returns decided versions", () => {
    const ps = new PartialSolution<number, Ranges<number>>();
    ps.addDecision("foo", 5, single(5));
    ps.addDecision("bar", 3, single(3));
    const sol = ps.toSolution();
    expect(sol.get("foo")).toBe(5);
    expect(sol.get("bar")).toBe(3);
  });
});
