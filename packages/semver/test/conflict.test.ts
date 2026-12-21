import { solve } from "pubgrub-ts";
import { describe, expect, test } from "vitest";
import { format, type SemVer } from "../src/index.js";
import { makeProvider, rootDeps } from "./helpers.js";

describe("solve — example 3 (performing conflict resolution)", () => {
  test("learns foo >=2.0.0 is unusable and backtracks to foo 1.0.0", async () => {
    const provider = makeProvider({
      foo: { "1.0.0": {}, "2.0.0": { bar: "^1.0.0" } },
      bar: { "1.0.0": { foo: "^1.0.0" } },
    });
    const result = await solve({ rootDeps: rootDeps({ foo: ">=1.0.0" }), provider });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(format(result.solution.get("foo") as SemVer)).toBe("1.0.0");
      expect(result.solution.has("bar")).toBe(false);
    }
  });
});

describe("solve — example 4 (conflict resolution with a partial satisfier)", () => {
  test("resolves the transitive target conflict through left/right/shared", async () => {
    const provider = makeProvider({
      foo: { "1.0.0": {}, "1.1.0": { left: "^1.0.0", right: "^1.0.0" } },
      left: { "1.0.0": { shared: ">=1.0.0" } },
      right: { "1.0.0": { shared: "<2.0.0" } },
      shared: { "1.0.0": { target: "^1.0.0" }, "2.0.0": {} },
      target: { "1.0.0": {}, "2.0.0": {} },
    });
    const result = await solve({
      rootDeps: rootDeps({ foo: "^1.0.0", target: "^2.0.0" }),
      provider,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(format(result.solution.get("foo") as SemVer)).toBe("1.0.0");
      expect(format(result.solution.get("target") as SemVer)).toBe("2.0.0");
    }
  });
});

describe("solve — no solution", () => {
  test("returns ok:false with a derived rootCause (linear error world)", async () => {
    const provider = makeProvider({
      foo: { "1.0.0": { bar: "^2.0.0" } },
      bar: { "2.0.0": { baz: "^3.0.0" } },
      baz: { "1.0.0": {}, "3.0.0": {} },
    });
    const result = await solve({
      rootDeps: rootDeps({ foo: "^1.0.0", baz: "^1.0.0" }),
      provider,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.rootCause.kind.type).toBe("derived");
    }
  });

  test("direct version conflict has no solution", async () => {
    const provider = makeProvider({
      a: { "1.0.0": { c: "^1.0.0" } },
      b: { "1.0.0": { c: "^2.0.0" } },
      c: { "1.0.0": {}, "2.0.0": {} },
    });
    const result = await solve({ rootDeps: rootDeps({ a: "^1.0.0", b: "^1.0.0" }), provider });
    expect(result.ok).toBe(false);
  });
});
