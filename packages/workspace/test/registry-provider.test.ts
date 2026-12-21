import { solve } from "pubgrub-ts";
import { format, parse, parseRange } from "pubgrub-ts-semver";
import { describe, expect, test } from "vitest";
import {
  type Packument,
  RegistryProvider,
  RegistryUnreachableError,
} from "../src/registry-provider.js";

const packuments: Record<string, Packument> = {
  foo: {
    versions: {
      "1.0.0": { dependencies: { bar: "^1.0.0" } },
      "2.0.0": {},
    },
  },
  bar: { versions: { "1.0.0": {}, "1.5.0": {} } },
};
const fetcher = async (pkg: string): Promise<Packument | null> => packuments[pkg] ?? null;

describe("RegistryProvider", () => {
  test("an unreachable package is asked once per provider; later calls rethrow", async () => {
    let calls = 0;
    const p = new RegistryProvider(async (pkg) => {
      calls++;
      throw new RegistryUnreachableError(pkg, "no answer within 30s");
    });
    await expect(p.chooseVersion("foo", parseRange("*"))).rejects.toThrow(RegistryUnreachableError);
    await expect(p.prioritize("foo", parseRange("*"))).rejects.toThrow(RegistryUnreachableError);
    await expect(p.dependencies("foo", parse("1.0.0"))).rejects.toThrow(RegistryUnreachableError);
    expect(calls).toBe(1);
  });

  test("chooseVersion picks the highest version in the set", async () => {
    const p = new RegistryProvider(fetcher);
    expect(await p.chooseVersion("foo", parseRange("*"))).toEqual(parse("2.0.0"));
    expect(await p.chooseVersion("bar", parseRange("^1.0.0"))).toEqual(parse("1.5.0"));
    expect(await p.chooseVersion("missing", parseRange("*"))).toBe(null);
  });

  test("dependencies parses ranges into SemverSets", async () => {
    const p = new RegistryProvider(fetcher);
    const deps = await p.dependencies("foo", parse("1.0.0"));
    expect("unavailable" in deps).toBe(false);
    if (!("unavailable" in deps)) {
      expect(deps.get("bar")?.equals(parseRange("^1.0.0"))).toBe(true);
    }
  });

  test("an unknown version is Unavailable", async () => {
    const p = new RegistryProvider(fetcher);
    expect(await p.dependencies("foo", parse("9.9.9"))).toEqual({ unavailable: "foo" });
  });

  test("prioritize prefers fewer candidates", async () => {
    const p = new RegistryProvider(fetcher);
    const few = await p.prioritize("foo", parseRange("^2.0.0")); // 1 candidate
    const many = await p.prioritize("bar", parseRange("*")); // 2 candidates
    expect(few).toBeGreaterThan(many);
  });

  test("caches each packument fetch", async () => {
    let calls = 0;
    const counting = async (pkg: string): Promise<Packument | null> => {
      calls++;
      return packuments[pkg] ?? null;
    };
    const p = new RegistryProvider(counting);
    await p.chooseVersion("foo", parseRange("*"));
    await p.dependencies("foo", parse("1.0.0"));
    expect(calls).toBe(1);
  });

  test("non-semver specs (npm: alias, github:) are dropped and the solve still succeeds", async () => {
    const pkgs: Record<string, Packument> = {
      app: {
        versions: { "1.0.0": { dependencies: { x: "npm:y@^1.0.0", g: "github:a/b", z: "^1" } } },
      },
      y: { versions: { "1.0.0": {} } },
      z: { versions: { "1.0.0": {} } },
    };
    const provider = new RegistryProvider(async (pkg) => pkgs[pkg] ?? null);
    const deps = await provider.dependencies("app", parse("1.0.0"));
    expect("unavailable" in deps).toBe(false);
    if (!("unavailable" in deps)) expect([...deps.keys()]).toEqual(["z"]);
    const result = await solve({ rootDeps: new Map([["app", parseRange("^1.0.0")]]), provider });
    expect(result.ok).toBe(true);
    if (result.ok) expect([...result.solution.keys()].sort()).toEqual(["app", "z"]);
  });

  test("node-semver spellings (v prefix, spaced operators) are kept as real constraints", async () => {
    const pkgs: Record<string, Packument> = {
      app: { versions: { "1.0.0": { dependencies: { z: "v1.2.3", w: ">= 1.5.0 < 2" } } } },
    };
    const provider = new RegistryProvider(async (pkg) => pkgs[pkg] ?? null);
    const deps = await provider.dependencies("app", parse("1.0.0"));
    expect("unavailable" in deps).toBe(false);
    if (!("unavailable" in deps)) {
      expect(deps.get("z")?.equals(parseRange("1.2.3"))).toBe(true);
      expect(deps.get("w")?.equals(parseRange(">=1.5.0 <2.0.0"))).toBe(true);
    }
  });

  test("a spaced range in a packument resolves to the highest 1.x", async () => {
    const spaced: Record<string, Packument> = {
      app: { versions: { "1.0.0": { dependencies: { lib: ">= 1.5.0 < 2" } } } },
      lib: { versions: { "1.4.0": {}, "1.5.0": {}, "1.9.0": {}, "2.0.0": {} } },
    };
    const provider = new RegistryProvider(async (pkg) => spaced[pkg] ?? null);
    const result = await solve({ rootDeps: new Map([["app", parseRange("^1.0.0")]]), provider });
    expect(result.ok).toBe(true);
    if (result.ok) {
      const lib = result.solution.get("lib");
      expect(lib && format(lib)).toBe("1.9.0");
    }
  });
});
