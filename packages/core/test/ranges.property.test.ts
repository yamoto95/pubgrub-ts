import fc from "fast-check";
import { describe, test } from "vitest";
import { Ranges } from "../src/ranges.js";

const num = (a: number, b: number) => a - b;

/** Random normalized Ranges, built by unioning random half-open intervals. */
const arbRanges = fc
  .array(fc.tuple(fc.integer({ min: -50, max: 50 }), fc.integer({ min: 1, max: 20 })), {
    maxLength: 6,
  })
  .map((pairs) =>
    pairs.reduce(
      (acc, [lo, len]) => acc.union(Ranges.between(num, lo, lo + len)),
      Ranges.empty(num),
    ),
  );

const arbVersion = fc.integer({ min: -60, max: 60 });

/** Independent check that a Ranges is in canonical form. */
function isNormalized(r: Ranges<number>): boolean {
  const ivs = r.intervals;
  for (let k = 0; k < ivs.length; k++) {
    const iv = ivs[k];
    if (!iv) return false;
    if (iv.start && iv.end) {
      const c = num(iv.start.value, iv.end.value);
      if (c > 0) return false;
      if (c === 0 && !(iv.start.inclusive && iv.end.inclusive)) return false;
    }
    if (k > 0) {
      const prev = ivs[k - 1];
      if (!prev?.end || !iv.start) return false;
      const c = num(prev.end.value, iv.start.value);
      if (c > 0) return false; // overlapping or out of order
      if (c === 0 && (prev.end.inclusive || iv.start.inclusive)) return false; // should have merged
    }
  }
  return true;
}

describe("Ranges algebraic laws", () => {
  test("double complement is identity", () => {
    fc.assert(fc.property(arbRanges, (a) => a.complement().complement().equals(a)));
  });

  test("x ∩ ¬x is empty", () => {
    fc.assert(fc.property(arbRanges, (a) => a.intersect(a.complement()).isEmpty));
  });

  test("x ∪ ¬x is full", () => {
    fc.assert(fc.property(arbRanges, (a) => a.union(a.complement()).equals(Ranges.full(num))));
  });

  test("contains is exclusive with complement", () => {
    fc.assert(
      fc.property(arbRanges, arbVersion, (a, v) => a.contains(v) !== a.complement().contains(v)),
    );
  });

  test("intersect is commutative", () => {
    fc.assert(fc.property(arbRanges, arbRanges, (a, b) => a.intersect(b).equals(b.intersect(a))));
  });

  test("union is commutative", () => {
    fc.assert(fc.property(arbRanges, arbRanges, (a, b) => a.union(b).equals(b.union(a))));
  });

  test("intersect is associative", () => {
    fc.assert(
      fc.property(arbRanges, arbRanges, arbRanges, (a, b, c) =>
        a
          .intersect(b)
          .intersect(c)
          .equals(a.intersect(b.intersect(c))),
      ),
    );
  });

  test("union is associative", () => {
    fc.assert(
      fc.property(arbRanges, arbRanges, arbRanges, (a, b, c) =>
        a
          .union(b)
          .union(c)
          .equals(a.union(b.union(c))),
      ),
    );
  });

  test("intersect distributes over union", () => {
    fc.assert(
      fc.property(arbRanges, arbRanges, arbRanges, (a, b, c) =>
        a.intersect(b.union(c)).equals(a.intersect(b).union(a.intersect(c))),
      ),
    );
  });

  test("De Morgan: ¬(a ∪ b) = ¬a ∩ ¬b", () => {
    fc.assert(
      fc.property(arbRanges, arbRanges, (a, b) =>
        a.union(b).complement().equals(a.complement().intersect(b.complement())),
      ),
    );
  });

  test("a ∩ b ⊆ a, and subsetOf is reflexive", () => {
    fc.assert(
      fc.property(arbRanges, arbRanges, (a, b) => a.intersect(b).subsetOf(a) && a.subsetOf(a)),
    );
  });

  test("intersects is symmetric", () => {
    fc.assert(fc.property(arbRanges, arbRanges, (a, b) => a.intersects(b) === b.intersects(a)));
  });
});

describe("Ranges normal form preservation", () => {
  test("generator output is normalized", () => {
    fc.assert(fc.property(arbRanges, (a) => isNormalized(a)));
  });

  test("complement / intersect / union / difference all preserve normal form", () => {
    fc.assert(
      fc.property(
        arbRanges,
        arbRanges,
        (a, b) =>
          isNormalized(a.complement()) &&
          isNormalized(a.intersect(b)) &&
          isNormalized(a.union(b)) &&
          isNormalized(a.difference(b)),
      ),
    );
  });
});
