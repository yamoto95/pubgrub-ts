import { describe, expect, test } from "vitest";
import { parseRange } from "../src/range.js";
import { parse } from "../src/semver.js";

const inSet = (range: string, ver: string) => parseRange(range).contains(parse(ver));

describe("npm range parser: caret", () => {
  test("^1.2.3 spans [1.2.3, 2.0.0)", () => {
    expect(inSet("^1.2.3", "1.2.3")).toBe(true);
    expect(inSet("^1.2.3", "1.9.9")).toBe(true);
    expect(inSet("^1.2.3", "2.0.0")).toBe(false);
    expect(inSet("^1.2.3", "1.2.2")).toBe(false);
  });
  test("caret on 0.x pins the minor / patch", () => {
    expect(inSet("^0.2.3", "0.2.5")).toBe(true);
    expect(inSet("^0.2.3", "0.3.0")).toBe(false);
    expect(inSet("^0.0.3", "0.0.3")).toBe(true);
    expect(inSet("^0.0.3", "0.0.4")).toBe(false);
  });
  test("partial caret", () => {
    expect(inSet("^1", "1.5.0")).toBe(true);
    expect(inSet("^1", "2.0.0")).toBe(false);
    expect(inSet("^1.2", "1.2.0")).toBe(true);
    expect(inSet("^1.2", "2.0.0")).toBe(false);
  });
});

describe("npm range parser: tilde", () => {
  test("~1.2.3 spans [1.2.3, 1.3.0)", () => {
    expect(inSet("~1.2.3", "1.2.9")).toBe(true);
    expect(inSet("~1.2.3", "1.3.0")).toBe(false);
  });
  test("partial tilde", () => {
    expect(inSet("~1.2", "1.2.0")).toBe(true);
    expect(inSet("~1.2", "1.3.0")).toBe(false);
    expect(inSet("~1", "1.9.9")).toBe(true);
    expect(inSet("~1", "2.0.0")).toBe(false);
  });
});

describe("npm range parser: x-range and star", () => {
  test("1.x / 1.2.x / * / empty", () => {
    expect(inSet("1.x", "1.0.0")).toBe(true);
    expect(inSet("1.x", "2.0.0")).toBe(false);
    expect(inSet("1.2.x", "1.2.5")).toBe(true);
    expect(inSet("1.2.x", "1.3.0")).toBe(false);
    expect(inSet("*", "9.9.9")).toBe(true);
    expect(inSet("", "9.9.9")).toBe(true);
  });
});

describe("npm range parser: comparators, AND, exact", () => {
  test("comparison operators", () => {
    expect(inSet(">=1.2.3", "1.2.3")).toBe(true);
    expect(inSet(">1.2.3", "1.2.3")).toBe(false);
    expect(inSet("<2.0.0", "1.9.9")).toBe(true);
    expect(inSet("<=1.5.0", "1.5.0")).toBe(true);
  });
  test("whitespace is AND", () => {
    expect(inSet(">=1.0.0 <2.0.0", "1.5.0")).toBe(true);
    expect(inSet(">=1.0.0 <2.0.0", "2.0.0")).toBe(false);
    expect(inSet(">=1.0.0 <2.0.0", "0.9.0")).toBe(false);
  });
  test("exact", () => {
    expect(inSet("=1.2.3", "1.2.3")).toBe(true);
    expect(inSet("1.2.3", "1.2.3")).toBe(true);
    expect(inSet("1.2.3", "1.2.4")).toBe(false);
  });
});

describe("npm range parser: union and hyphen", () => {
  test("|| is union", () => {
    expect(inSet(">=1.0.0 <2.0.0 || >=3.0.0", "1.5.0")).toBe(true);
    expect(inSet(">=1.0.0 <2.0.0 || >=3.0.0", "2.5.0")).toBe(false);
    expect(inSet(">=1.0.0 <2.0.0 || >=3.0.0", "4.0.0")).toBe(true);
  });
  test("hyphen ranges", () => {
    expect(inSet("1.2.3 - 2.3.4", "1.2.3")).toBe(true);
    expect(inSet("1.2.3 - 2.3.4", "2.3.4")).toBe(true);
    expect(inSet("1.2.3 - 2.3.4", "2.3.5")).toBe(false);
    expect(inSet("1.2.3 - 2", "2.9.9")).toBe(true);
    expect(inSet("1.2.3 - 2", "3.0.0")).toBe(false);
    expect(inSet("1.2 - 2.3", "1.2.0")).toBe(true);
    expect(inSet("1.2 - 2.3", "2.4.0")).toBe(false);
  });
});

describe("npm range parser: prerelease opt-in (AND-group rule)", () => {
  test("prerelease admitted only for a comparator with the same tuple", () => {
    expect(inSet(">=1.2.3-beta <2.0.0", "1.2.3-rc")).toBe(true);
    expect(inSet(">=1.2.3-beta <2.0.0", "1.2.3-alpha")).toBe(false);
    expect(inSet(">=1.2.3-beta <2.0.0", "1.5.0-alpha")).toBe(false);
    expect(inSet(">=1.2.3-beta <2.0.0", "1.5.0")).toBe(true);
  });
  test("plain ranges reject in-range prereleases", () => {
    expect(inSet("^1.2.3", "1.5.0-beta")).toBe(false);
  });
  test("caret with prerelease pins the tuple", () => {
    expect(inSet("^1.2.3-beta", "1.2.3-rc")).toBe(true);
    expect(inSet("^1.2.3-beta", "1.2.4-rc")).toBe(false);
    expect(inSet("^1.2.3-beta", "1.5.0")).toBe(true);
  });
});

describe("npm range parser: spellings node-semver accepts", () => {
  const same = (a: string, b: string) => parseRange(a).equals(parseRange(b));

  test("whitespace between an operator and its version", () => {
    expect(inSet(">= 1.5.0", "1.9.0")).toBe(true);
    expect(inSet(">= 1.5.0", "1.4.0")).toBe(false);
    expect(inSet(">= 1.5.0 < 2", "1.9.0")).toBe(true);
    expect(inSet(">= 1.5.0 < 2", "2.0.0")).toBe(false);
    expect(inSet("> 1", "2.0.0")).toBe(true);
    expect(inSet("< 2", "1.9.9")).toBe(true);
    expect(inSet("^ 1.2.3", "1.9.0")).toBe(true);
    expect(same("~ 1.2.3", "~1.2.3")).toBe(true);
  });
  test("a leading v on versions", () => {
    expect(same("v1.2.3", "1.2.3")).toBe(true);
    expect(same("=v1.2.3", "1.2.3")).toBe(true);
    expect(same(">=v1.0.0", ">=1.0.0")).toBe(true);
  });
  test("build metadata is ignored", () => {
    expect(same("1.2.3+build", "1.2.3")).toBe(true);
    expect(same(">=1.0.0+b.1 <2", ">=1.0.0 <2")).toBe(true);
  });
  test("~> means ~", () => {
    expect(same("~>1.2", "~1.2")).toBe(true);
    expect(same("~> 1.2.3", "~1.2.3")).toBe(true);
  });
  test("spellings node-semver rejects still throw", () => {
    for (const bad of ["v", "v 1.2.3", "> = 1", ">", ">=", "^", "~>", ">=1 <"]) {
      expect(() => parseRange(bad), bad).toThrow();
    }
  });
  test("a numeric component beyond Number.MAX_SAFE_INTEGER throws", () => {
    expect(() => parseRange("99999999999999999999")).toThrow();
    expect(() => parseRange("^1.99999999999999999999.0")).toThrow();
  });
});
