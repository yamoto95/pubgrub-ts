import { describe, expect, test } from "vitest";
import { OfflineProvider } from "../src/offline-provider.js";
import { Ranges } from "../src/ranges.js";

const num = (a: number, b: number) => a - b;
const r = (lo: number, hi: number) => Ranges.between(num, lo, hi);
type Deps = ReadonlyMap<string, Ranges<number>>;

const registry = new Map<string, Array<{ version: number; deps: Deps }>>([
  [
    "foo",
    [
      { version: 1, deps: new Map([["bar", r(1, 5)]]) },
      { version: 2, deps: new Map([["bar", r(5, 10)]]) },
    ],
  ],
  [
    "bar",
    [
      { version: 3, deps: new Map() },
      { version: 7, deps: new Map() },
    ],
  ],
]);
const provider = new OfflineProvider(registry, num);

describe("OfflineProvider", () => {
  test("chooseVersion picks the highest matching version", () => {
    expect(provider.chooseVersion("foo", Ranges.full(num))).toBe(2);
    expect(provider.chooseVersion("foo", r(1, 2))).toBe(1);
    expect(provider.chooseVersion("bar", r(0, 5))).toBe(3);
    expect(provider.chooseVersion("foo", r(100, 200))).toBe(null);
    expect(provider.chooseVersion("missing", Ranges.full(num))).toBe(null);
  });

  test("dependencies returns the registered map", () => {
    const deps = provider.dependencies("foo", 1);
    expect("unavailable" in deps).toBe(false);
    if (!("unavailable" in deps)) {
      expect(deps.get("bar")?.equals(r(1, 5))).toBe(true);
    }
  });

  test("dependencies of an unknown version is Unavailable", () => {
    expect(provider.dependencies("foo", 99)).toEqual({ unavailable: "foo" });
  });

  test("prioritize prefers fewer candidates (higher number wins)", () => {
    expect(provider.prioritize("foo", r(1, 2))).toBeGreaterThan(
      provider.prioritize("foo", Ranges.full(num)),
    );
  });
});
