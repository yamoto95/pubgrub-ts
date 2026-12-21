import { type Assignment, OfflineProvider, ProviderError, solve } from "pubgrub-ts";
import { describe, expect, test } from "vitest";
import { compare, format, parse, parseRange, type SemVer, type SemverSet } from "../src/index.js";

type Entry = { version: SemVer; deps: ReadonlyMap<string, SemverSet> };

/** Build a registry from a plain spec: pkg -> version -> (dep -> range). */
function registry(
  spec: Record<string, Record<string, Record<string, string>>>,
): Map<string, Entry[]> {
  const m = new Map<string, Entry[]>();
  for (const [pkg, versions] of Object.entries(spec)) {
    const entries = Object.entries(versions).map(([v, deps]) => ({
      version: parse(v),
      deps: new Map(Object.entries(deps).map(([d, range]) => [d, parseRange(range)])),
    }));
    m.set(pkg, entries);
  }
  return m;
}

const rootDeps = (deps: Record<string, string>): Map<string, SemverSet> =>
  new Map(Object.entries(deps).map(([d, range]) => [d, parseRange(range)]));

describe("solve — example 1 (no conflicts)", () => {
  test("root → foo ^1.0.0, foo → bar ^1.0.0, bar 1.0.0/2.0.0", async () => {
    const provider = new OfflineProvider(
      registry({
        foo: { "1.0.0": { bar: "^1.0.0" } },
        bar: { "1.0.0": {}, "2.0.0": {} },
      }),
      compare,
    );
    const result = await solve({ rootDeps: rootDeps({ foo: "^1.0.0" }), provider });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(format(result.solution.get("foo") as SemVer)).toBe("1.0.0");
      expect(format(result.solution.get("bar") as SemVer)).toBe("1.0.0");
    }
  });
});

describe("solve — example 2 (avoiding conflict during decision making)", () => {
  test("foo 1.1.0 is rejected without backtracking; bar 1.1.0 chosen", async () => {
    const provider = new OfflineProvider(
      registry({
        foo: { "1.0.0": {}, "1.1.0": { bar: "^2.0.0" } },
        bar: { "1.0.0": {}, "1.1.0": {}, "2.0.0": {} },
      }),
      compare,
    );
    const trace: Assignment<SemVer, SemverSet>[] = [];
    const result = await solve({
      rootDeps: rootDeps({ foo: "^1.0.0", bar: "^1.0.0" }),
      provider,
      onAssignment: (a) => trace.push(a),
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(format(result.solution.get("foo") as SemVer)).toBe("1.0.0");
      expect(format(result.solution.get("bar") as SemVer)).toBe("1.1.0");
    }
    // foo 1.1.0 must never be decided — it is excluded by a derivation instead.
    const fooDecisions = trace.filter(
      (a): a is Extract<Assignment<SemVer, SemverSet>, { kind: "decision" }> =>
        a.kind === "decision" && a.package === "foo",
    );
    expect(fooDecisions.length).toBe(1);
    expect(format(fooDecisions[0]?.version as SemVer)).toBe("1.0.0");
  });
});

describe("solve — error handling", () => {
  test("an aborted signal rejects", async () => {
    const provider = new OfflineProvider(registry({ foo: { "1.0.0": {} } }), compare);
    const controller = new AbortController();
    controller.abort();
    await expect(
      solve({ rootDeps: rootDeps({ foo: "^1.0.0" }), provider, signal: controller.signal }),
    ).rejects.toThrow();
  });

  test("a throwing provider is wrapped in ProviderError", async () => {
    const provider = {
      chooseVersion(): SemVer | null {
        throw new Error("boom");
      },
      dependencies(): ReadonlyMap<string, SemverSet> {
        return new Map();
      },
    };
    await expect(solve({ rootDeps: rootDeps({ foo: "^1.0.0" }), provider })).rejects.toThrow(
      ProviderError,
    );
  });
});
