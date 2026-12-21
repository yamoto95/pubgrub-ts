import { describe, expect, test } from "vitest";
import { Ranges } from "../src/ranges.js";
import { Term } from "../src/term.js";

const num = (a: number, b: number) => a - b;
const r = (lo: number, hi: number) => Ranges.between(num, lo, hi);

describe("Term.relationTo", () => {
  test("positive subset is satisfied", () => {
    expect(Term.positive(r(2, 4)).relationTo(Term.positive(r(1, 10)))).toBe("satisfied");
  });

  test("disjoint positives contradict", () => {
    expect(Term.positive(r(2, 4)).relationTo(Term.positive(r(5, 8)))).toBe("contradicted");
  });

  test("overlapping positives are inconclusive", () => {
    expect(Term.positive(r(1, 5)).relationTo(Term.positive(r(3, 8)))).toBe("inconclusive");
  });

  test("a value inside the forbidden set contradicts a negative term", () => {
    // foo in [15,20) contradicts (not foo in [10,20))
    expect(Term.positive(r(15, 20)).relationTo(Term.negative(r(10, 20)))).toBe("contradicted");
  });

  test("a value outside the forbidden set satisfies a negative term", () => {
    // foo in [25,30) satisfies (not foo in [10,20))
    expect(Term.positive(r(25, 30)).relationTo(Term.negative(r(10, 20)))).toBe("satisfied");
  });
});

describe("Term.intersect sign rules", () => {
  test("pos ∧ pos = pos(∩)", () => {
    expect(
      Term.positive(r(1, 10))
        .intersect(Term.positive(r(5, 20)))
        .equals(Term.positive(r(5, 10))),
    ).toBe(true);
  });

  test("pos ∧ neg = pos(∖)", () => {
    expect(
      Term.positive(r(1, 10))
        .intersect(Term.negative(r(5, 20)))
        .equals(Term.positive(r(1, 5))),
    ).toBe(true);
  });

  test("neg ∧ neg = neg(∪)", () => {
    const expected = Term.negative(r(1, 5).union(r(10, 15)));
    expect(
      Term.negative(r(1, 5))
        .intersect(Term.negative(r(10, 15)))
        .equals(expected),
    ).toBe(true);
  });
});

describe("Term basics", () => {
  test("negate flips the sign, keeps the set", () => {
    expect(
      Term.positive(r(1, 5))
        .negate()
        .equals(Term.negative(r(1, 5))),
    ).toBe(true);
    expect(
      Term.negative(r(1, 5))
        .negate()
        .equals(Term.positive(r(1, 5))),
    ).toBe(true);
  });

  test("toString", () => {
    expect(Term.positive(r(1, 5)).toString()).toBe(">=1 <5");
    expect(Term.negative(r(1, 5)).toString()).toBe("not >=1 <5");
  });
});
