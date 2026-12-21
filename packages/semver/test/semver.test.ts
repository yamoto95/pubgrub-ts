import { describe, expect, test } from "vitest";
import { compare, format, parse } from "../src/semver.js";

describe("SemVer parse", () => {
  test("parses core, prerelease, and build", () => {
    const v = parse("1.2.3-rc.1+build.5");
    expect(v.major).toBe(1);
    expect(v.minor).toBe(2);
    expect(v.patch).toBe(3);
    expect(v.prerelease).toEqual(["rc", 1]);
    expect(v.build).toEqual(["build", "5"]);
  });

  test("numeric prerelease identifiers parse as numbers", () => {
    expect(parse("1.0.0-1").prerelease).toEqual([1]);
    expect(parse("1.0.0-0").prerelease).toEqual([0]);
  });

  test("rejects invalid versions", () => {
    for (const bad of ["1.0", "v1.0.0.0", "1.0.0-", "01.0.0", "1.0.0-01", "", "1.2.3.4"]) {
      expect(() => parse(bad), bad).toThrow();
    }
  });

  test("rejects a numeric component beyond Number.MAX_SAFE_INTEGER", () => {
    expect(() => parse("99999999999999999999.0.0")).toThrow();
    expect(() => parse("1.9007199254740992.0")).toThrow();
    expect(parse("9007199254740991.0.0").major).toBe(Number.MAX_SAFE_INTEGER);
  });
});

describe("SemVer compare", () => {
  test("SemVer 2.0.0 §11 precedence chain", () => {
    const chain = [
      "1.0.0-alpha",
      "1.0.0-alpha.1",
      "1.0.0-alpha.beta",
      "1.0.0-beta",
      "1.0.0-beta.2",
      "1.0.0-beta.11",
      "1.0.0-rc.1",
      "1.0.0",
    ];
    for (let i = 0; i + 1 < chain.length; i++) {
      expect(
        compare(parse(chain[i] as string), parse(chain[i + 1] as string)),
        `${chain[i]} < ${chain[i + 1]}`,
      ).toBeLessThan(0);
      expect(compare(parse(chain[i + 1] as string), parse(chain[i] as string))).toBeGreaterThan(0);
    }
  });

  test("core precedence before prerelease", () => {
    expect(compare(parse("1.0.0"), parse("2.0.0"))).toBeLessThan(0);
    expect(compare(parse("1.2.0"), parse("1.10.0"))).toBeLessThan(0);
    expect(compare(parse("1.0.9"), parse("1.0.10"))).toBeLessThan(0);
  });

  test("build metadata is ignored in precedence", () => {
    expect(compare(parse("1.0.0+a"), parse("1.0.0+b"))).toBe(0);
    expect(compare(parse("1.0.0-x+1"), parse("1.0.0-x+2"))).toBe(0);
  });

  test("equal versions compare to 0", () => {
    expect(compare(parse("1.2.3"), parse("1.2.3"))).toBe(0);
  });
});

describe("SemVer format", () => {
  test("round-trips through parse", () => {
    for (const s of ["1.2.3", "1.0.0-alpha.1", "2.0.0-rc.1+build.5", "0.0.1", "1.0.0-0"]) {
      expect(format(parse(s))).toBe(s);
    }
  });
});
