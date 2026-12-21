import { describe, expect, test } from "vitest";
import { Incompatibility } from "../src/incompatibility.js";
import { Ranges } from "../src/ranges.js";
import { Term } from "../src/term.js";

const num = (a: number, b: number) => a - b;
const r = (lo: number, hi: number) => Ranges.between(num, lo, hi);

describe("Incompatibility factories", () => {
  test("dependency builds {depender: positive, dependency: negative}", () => {
    const inc = Incompatibility.dependency("foo", r(10, 20), "bar", r(20, 30));
    expect(inc.terms.get("foo")?.equals(Term.positive(r(10, 20)))).toBe(true);
    expect(inc.terms.get("bar")?.equals(Term.negative(r(20, 30)))).toBe(true);
    expect(inc.kind.type).toBe("dependency");
  });

  test("noVersions builds {pkg: positive}", () => {
    const inc = Incompatibility.noVersions("foo", r(10, 20));
    expect(inc.terms.get("foo")?.equals(Term.positive(r(10, 20)))).toBe(true);
    expect(inc.kind.type).toBe("noVersions");
  });

  test("rootDependency has only the dependency term (root term omitted)", () => {
    const inc = Incompatibility.rootDependency("root", "foo", r(10, 20));
    expect(inc.terms.size).toBe(1);
    expect(inc.terms.get("foo")?.equals(Term.negative(r(10, 20)))).toBe(true);
    expect(inc.kind.type).toBe("dependency");
  });
});

describe("Incompatibility.relation", () => {
  // terms: foo positive[10,20), bar negative[20,30)
  const inc = Incompatibility.dependency("foo", r(10, 20), "bar", r(20, 30));

  test("satisfied when every term is satisfied", () => {
    const get = (p: string) =>
      p === "foo" ? Term.positive(r(12, 15)) : p === "bar" ? Term.positive(r(35, 40)) : null;
    expect(inc.relation(get)).toEqual({ type: "satisfied" });
  });

  test("almostSatisfied when exactly one term is unsettled", () => {
    const get = (p: string) => (p === "foo" ? Term.positive(r(12, 15)) : null);
    const rel = inc.relation(get);
    expect(rel.type).toBe("almostSatisfied");
    if (rel.type === "almostSatisfied") {
      expect(rel.package).toBe("bar");
      expect(rel.term.equals(Term.negative(r(20, 30)))).toBe(true);
    }
  });

  test("contradicted when a term is contradicted", () => {
    const get = (p: string) => (p === "foo" ? Term.positive(r(100, 200)) : null);
    expect(inc.relation(get)).toEqual({ type: "contradicted" });
  });

  test("inconclusive when two terms are unsettled", () => {
    const get = (p: string) => (p === "foo" ? Term.positive(r(15, 25)) : null);
    expect(inc.relation(get)).toEqual({ type: "inconclusive" });
  });
});

describe("Incompatibility normalization", () => {
  test("merges duplicate-package terms via intersection", () => {
    const c1 = Incompatibility.noVersions("a", r(1, 2));
    const c2 = Incompatibility.noVersions("b", r(1, 2));
    const inc = Incompatibility.fromTerms(
      [
        ["foo", Term.positive(r(10, 30))],
        ["foo", Term.positive(r(20, 40))],
      ],
      { type: "derived", cause1: c1, cause2: c2 },
    );
    expect(inc.terms.size).toBe(1);
    expect(inc.terms.get("foo")?.equals(Term.positive(r(20, 30)))).toBe(true);
  });
});
