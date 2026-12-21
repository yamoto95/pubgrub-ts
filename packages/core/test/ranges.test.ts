import { describe, expect, test } from "vitest";
import { Ranges } from "../src/ranges.js";

const num = (a: number, b: number) => a - b;

describe("Ranges factories", () => {
  test("empty / full / singleton / between", () => {
    expect(Ranges.empty(num).isEmpty).toBe(true);
    expect(Ranges.full(num).contains(42)).toBe(true);

    const s = Ranges.singleton(num, 3);
    expect(s.contains(3)).toBe(true);
    expect(s.contains(4)).toBe(false);

    const r = Ranges.between(num, 1, 5); // [1, 5)
    expect(r.contains(1)).toBe(true);
    expect(r.contains(3)).toBe(true);
    expect(r.contains(5)).toBe(false);
    expect(r.contains(0)).toBe(false);
  });

  test("empty contains nothing; full contains extremes", () => {
    expect(Ranges.empty(num).contains(0)).toBe(false);
    expect(Ranges.full(num).contains(-1000)).toBe(true);
    expect(Ranges.full(num).isEmpty).toBe(false);
  });

  test("between with lo >= hi normalizes to empty", () => {
    expect(Ranges.between(num, 5, 5).isEmpty).toBe(true);
    expect(Ranges.between(num, 9, 2).isEmpty).toBe(true);
  });

  test("interval builds arbitrary bounds (inclusive/exclusive, unbounded)", () => {
    const atLeast2 = Ranges.interval(num, { value: 2, inclusive: true }, null);
    expect(atLeast2.contains(2)).toBe(true);
    expect(atLeast2.contains(1)).toBe(false);
    expect(atLeast2.contains(1000)).toBe(true);

    const below5excl = Ranges.interval(num, null, { value: 5, inclusive: false });
    expect(below5excl.contains(4)).toBe(true);
    expect(below5excl.contains(5)).toBe(false);

    const closed = Ranges.interval(
      num,
      { value: 1, inclusive: true },
      { value: 3, inclusive: true },
    );
    expect(closed.contains(3)).toBe(true); // [1,3]
    expect(closed.contains(0)).toBe(false);

    // degenerate -> empty
    expect(
      Ranges.interval(num, { value: 5, inclusive: false }, { value: 5, inclusive: false }).isEmpty,
    ).toBe(true);
  });
});

describe("Ranges equals", () => {
  test("structural equality on normal form", () => {
    expect(Ranges.between(num, 1, 5).equals(Ranges.between(num, 1, 5))).toBe(true);
    expect(Ranges.between(num, 1, 5).equals(Ranges.between(num, 1, 6))).toBe(false);
    expect(Ranges.empty(num).equals(Ranges.empty(num))).toBe(true);
    expect(Ranges.full(num).equals(Ranges.full(num))).toBe(true);
    expect(Ranges.empty(num).equals(Ranges.full(num))).toBe(false);
  });
});

describe("Ranges intersect", () => {
  test("overlapping intervals", () => {
    const a = Ranges.between(num, 1, 10);
    const b = Ranges.between(num, 5, 20);
    expect(a.intersect(b).equals(Ranges.between(num, 5, 10))).toBe(true);
  });

  test("touching at an exclusive boundary is empty", () => {
    expect(Ranges.between(num, 1, 10).intersect(Ranges.between(num, 10, 20)).isEmpty).toBe(true);
  });

  test("with full is identity; with empty is empty", () => {
    const a = Ranges.between(num, 3, 7);
    expect(a.intersect(Ranges.full(num)).equals(a)).toBe(true);
    expect(a.intersect(Ranges.empty(num)).isEmpty).toBe(true);
  });

  test("singleton intersection", () => {
    const a = Ranges.between(num, 1, 10);
    expect(a.intersect(Ranges.singleton(num, 5)).equals(Ranges.singleton(num, 5))).toBe(true);
    expect(a.intersect(Ranges.singleton(num, 10)).isEmpty).toBe(true);
  });
});

describe("Ranges complement", () => {
  test("complement of [1,5) excludes [1,5)", () => {
    const c = Ranges.between(num, 1, 5).complement();
    expect(c.contains(0)).toBe(true);
    expect(c.contains(1)).toBe(false);
    expect(c.contains(3)).toBe(false);
    expect(c.contains(5)).toBe(true);
    expect(c.contains(100)).toBe(true);
  });

  test("empty and full are complements", () => {
    expect(Ranges.empty(num).complement().equals(Ranges.full(num))).toBe(true);
    expect(Ranges.full(num).complement().isEmpty).toBe(true);
  });

  test("double complement is identity", () => {
    const a = Ranges.between(num, 2, 8);
    expect(a.complement().complement().equals(a)).toBe(true);
  });

  test("complement of a point keeps everything else", () => {
    const c = Ranges.singleton(num, 3).complement();
    expect(c.contains(3)).toBe(false);
    expect(c.contains(2)).toBe(true);
    expect(c.contains(4)).toBe(true);
  });
});

describe("Ranges union", () => {
  test("disjoint union", () => {
    const u = Ranges.between(num, 0, 5).union(Ranges.between(num, 10, 15));
    expect(u.contains(3)).toBe(true);
    expect(u.contains(7)).toBe(false);
    expect(u.contains(12)).toBe(true);
  });

  test("adjacent intervals merge", () => {
    const u = Ranges.between(num, 1, 2).union(Ranges.between(num, 2, 3));
    expect(u.equals(Ranges.between(num, 1, 3))).toBe(true);
  });

  test("overlapping intervals merge", () => {
    const u = Ranges.between(num, 1, 10).union(Ranges.between(num, 5, 20));
    expect(u.equals(Ranges.between(num, 1, 20))).toBe(true);
  });

  test("x union complement(x) is full", () => {
    const a = Ranges.between(num, 3, 7);
    expect(a.union(a.complement()).equals(Ranges.full(num))).toBe(true);
  });

  test("commutative", () => {
    const a = Ranges.between(num, 0, 5);
    const b = Ranges.between(num, 3, 12);
    expect(a.union(b).equals(b.union(a))).toBe(true);
  });
});

describe("Ranges difference", () => {
  test("removes the middle, leaving two intervals", () => {
    const a = Ranges.between(num, 0, 10);
    const b = Ranges.between(num, 3, 5);
    const expected = Ranges.between(num, 0, 3).union(Ranges.between(num, 5, 10));
    expect(a.difference(b).equals(expected)).toBe(true);
  });

  test("x minus x is empty", () => {
    const a = Ranges.between(num, 1, 9);
    expect(a.difference(a).isEmpty).toBe(true);
  });
});

describe("Ranges subsetOf / intersects", () => {
  test("subsetOf is reflexive and respects containment", () => {
    expect(Ranges.between(num, 2, 4).subsetOf(Ranges.between(num, 1, 10))).toBe(true);
    expect(Ranges.between(num, 1, 10).subsetOf(Ranges.between(num, 2, 4))).toBe(false);
    expect(Ranges.between(num, 1, 5).subsetOf(Ranges.between(num, 1, 5))).toBe(true);
  });

  test("empty is a subset of everything; everything is a subset of full", () => {
    expect(Ranges.empty(num).subsetOf(Ranges.between(num, 1, 5))).toBe(true);
    expect(Ranges.between(num, 1, 5).subsetOf(Ranges.full(num))).toBe(true);
    expect(Ranges.full(num).subsetOf(Ranges.between(num, 1, 5))).toBe(false);
  });

  test("subsetOf at shared boundaries", () => {
    expect(Ranges.between(num, 1, 5).subsetOf(Ranges.between(num, 1, 6))).toBe(true);
    expect(Ranges.between(num, 1, 6).subsetOf(Ranges.between(num, 1, 5))).toBe(false);
  });

  test("intersects detects overlap, excludes touching-exclusive and empty", () => {
    expect(Ranges.between(num, 1, 5).intersects(Ranges.between(num, 4, 10))).toBe(true);
    expect(Ranges.between(num, 1, 5).intersects(Ranges.between(num, 5, 10))).toBe(false);
    expect(Ranges.between(num, 1, 5).intersects(Ranges.empty(num))).toBe(false);
  });
});

describe("Ranges as VersionSet", () => {
  test("instance singleton and full mint from cmp", () => {
    const base = Ranges.empty(num);
    expect(base.singleton(5).equals(Ranges.singleton(num, 5))).toBe(true);
    expect(base.full().equals(Ranges.full(num))).toBe(true);
  });

  test("toString", () => {
    expect(Ranges.empty(num).toString()).toBe("∅");
    expect(Ranges.full(num).toString()).toBe("*");
    expect(Ranges.between(num, 1, 5).toString()).toBe(">=1 <5");
    expect(Ranges.interval(num, { value: 2, inclusive: true }, null).toString()).toBe(">=2");
    expect(
      Ranges.between(num, 1, 3)
        .union(Ranges.between(num, 5, 7))
        .toString(),
    ).toBe(">=1 <3 || >=5 <7");
  });
});
