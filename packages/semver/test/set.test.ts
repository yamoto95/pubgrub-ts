import fc from "fast-check";
import { Ranges } from "pubgrub-ts";
import { describe, expect, test } from "vitest";
import { compare, parse } from "../src/semver.js";
import { SemverSet } from "../src/set.js";

const cmp = compare;
const relRange = (lo: string, hi: string) =>
  SemverSet.of(Ranges.between(cmp, parse(lo), parse(hi)), Ranges.empty(cmp));

describe("SemverSet two-component separation", () => {
  test("a release range does not admit prereleases inside it", () => {
    const s = relRange("1.0.0", "2.0.0");
    expect(s.contains(parse("1.5.0"))).toBe(true);
    expect(s.contains(parse("1.5.0-beta"))).toBe(false);
  });

  test("singleton routes by prerelease-ness", () => {
    const rel = SemverSet.singleton(parse("1.2.3"));
    expect(rel.contains(parse("1.2.3"))).toBe(true);
    expect(rel.contains(parse("1.2.3-rc"))).toBe(false);

    const pre = SemverSet.singleton(parse("1.2.3-rc"));
    expect(pre.contains(parse("1.2.3-rc"))).toBe(true);
    expect(pre.contains(parse("1.2.3"))).toBe(false);
  });

  test("complement is exclusive within each component", () => {
    const s = SemverSet.singleton(parse("1.0.0"));
    const c = s.complement();
    expect(c.contains(parse("1.0.0"))).toBe(false);
    expect(c.contains(parse("2.0.0"))).toBe(true);
    // the prerelease component of s was empty, so its complement is full there
    expect(c.contains(parse("1.0.0-rc"))).toBe(true);
  });
});

describe("SemverSet boolean operations", () => {
  test("intersect / union", () => {
    const a = relRange("1.0.0", "3.0.0");
    const b = relRange("2.0.0", "4.0.0");
    expect(a.intersect(b).contains(parse("2.5.0"))).toBe(true);
    expect(a.intersect(b).contains(parse("1.5.0"))).toBe(false);
    expect(a.union(b).contains(parse("3.5.0"))).toBe(true);
    expect(a.union(b).contains(parse("1.5.0"))).toBe(true);
  });

  test("isEmpty / equals", () => {
    expect(SemverSet.empty().isEmpty).toBe(true);
    expect(SemverSet.full().isEmpty).toBe(false);
    expect(relRange("1.0.0", "2.0.0").equals(relRange("1.0.0", "2.0.0"))).toBe(true);
    expect(relRange("1.0.0", "2.0.0").equals(relRange("1.0.0", "3.0.0"))).toBe(false);
  });

  test("subsetOf / intersects", () => {
    const small = relRange("1.0.0", "2.0.0");
    const big = relRange("1.0.0", "5.0.0");
    expect(small.subsetOf(big)).toBe(true);
    expect(big.subsetOf(small)).toBe(false);
    expect(small.intersects(big)).toBe(true);
    expect(small.intersects(relRange("3.0.0", "4.0.0"))).toBe(false);
  });
});

const arbRel = fc
  .array(fc.tuple(fc.integer({ min: 0, max: 6 }), fc.integer({ min: 1, max: 4 })), { maxLength: 3 })
  .map((ps) =>
    ps.reduce(
      (acc, [lo, len]) =>
        acc.union(Ranges.between(cmp, parse(`${lo}.0.0`), parse(`${lo + len}.0.0`))),
      Ranges.empty(cmp),
    ),
  );
const arbSemverSet = fc.tuple(arbRel, arbRel).map(([r, p]) => SemverSet.of(r, p));

describe("SemverSet delegates the algebra correctly", () => {
  test("double complement is identity", () => {
    fc.assert(fc.property(arbSemverSet, (s) => s.complement().complement().equals(s)));
  });

  test("De Morgan across both components", () => {
    fc.assert(
      fc.property(arbSemverSet, arbSemverSet, (a, b) =>
        a.union(b).complement().equals(a.complement().intersect(b.complement())),
      ),
    );
  });
});
