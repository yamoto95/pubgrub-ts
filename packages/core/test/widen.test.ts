import { describe, expect, test } from "vitest";
import { Ranges } from "../src/ranges.js";
import { widenDependencies } from "../src/widen.js";

const num = (a: number, b: number) => a - b;
const r = (lo: number, hi: number) => Ranges.between(num, lo, hi);
const single = (v: number) => Ranges.singleton(num, v);
type Deps = ReadonlyMap<string, Ranges<number>>;

describe("widenDependencies", () => {
  test("merges consecutive versions with identical deps", () => {
    const versions = [1, 2, 3];
    const depsOf = (v: number): Deps =>
      v === 3 ? new Map([["bar", r(2, 3)]]) : new Map([["bar", r(1, 2)]]);
    const groups = widenDependencies(versions, depsOf, single);
    expect(groups.length).toBe(2);
    expect(groups[0]?.dependers.contains(1)).toBe(true);
    expect(groups[0]?.dependers.contains(2)).toBe(true);
    expect(groups[0]?.dependers.contains(3)).toBe(false);
    expect(groups[1]?.dependers.contains(3)).toBe(true);
  });

  test("splits then re-merges later runs", () => {
    const versions = [1, 2, 3];
    const depsOf = (v: number): Deps =>
      v === 1 ? new Map([["a", r(1, 2)]]) : new Map([["b", r(1, 2)]]);
    const groups = widenDependencies(versions, depsOf, single);
    expect(groups.length).toBe(2);
    expect(groups[0]?.dependers.contains(1)).toBe(true);
    expect(groups[1]?.dependers.contains(2)).toBe(true);
    expect(groups[1]?.dependers.contains(3)).toBe(true);
  });

  test("versions with no dependencies group together", () => {
    const versions = [1, 2];
    const depsOf = (): Deps => new Map();
    const groups = widenDependencies(versions, depsOf, single);
    expect(groups.length).toBe(1);
    expect(groups[0]?.deps.size).toBe(0);
  });

  test("different ranges for the same dep stay distinct", () => {
    const versions = [1, 2];
    const depsOf = (v: number): Deps =>
      v === 1 ? new Map([["bar", r(1, 2)]]) : new Map([["bar", r(1, 3)]]);
    const groups = widenDependencies(versions, depsOf, single);
    expect(groups.length).toBe(2);
  });
});
