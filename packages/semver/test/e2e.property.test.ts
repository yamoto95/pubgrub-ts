import fc from "fast-check";
import { OfflineProvider, solve } from "pubgrub-ts";
import { describe, test } from "vitest";
import { compare } from "../src/index.js";
import { bruteForceSolvable, registry, rootDeps, verifySolution } from "./helpers.js";

type Spec = { versions: string[]; deps: Array<[number, string]> };

/** Turn random per-package specs into a DAG registry (p_i depends only on p_j, j>i). */
function buildScenario(specs: Spec[]): {
  registrySpec: Record<string, Record<string, Record<string, string>>>;
  roots: Record<string, string>;
} {
  const n = specs.length;
  const name = (i: number) => `p${i}`;
  const registrySpec: Record<string, Record<string, Record<string, string>>> = {};
  for (let i = 0; i < n; i++) {
    const spec = specs[i];
    if (!spec) continue;
    const versions: Record<string, Record<string, string>> = {};
    for (const v of spec.versions) {
      const deps: Record<string, string> = {};
      const span = n - i - 1;
      if (span > 0) {
        for (const [targetRaw, range] of spec.deps) {
          const j = i + 1 + (targetRaw % span);
          deps[name(j)] = range;
        }
      }
      versions[v] = deps;
    }
    registrySpec[name(i)] = versions;
  }
  return { registrySpec, roots: { p0: "*" } };
}

const arbSpec: fc.Arbitrary<Spec> = fc.record({
  versions: fc.uniqueArray(fc.constantFrom("1.0.0", "2.0.0", "3.0.0"), {
    minLength: 1,
    maxLength: 3,
  }),
  deps: fc.array(
    fc.tuple(fc.nat(2), fc.constantFrom("*", "^1.0.0", "^2.0.0", "^3.0.0", ">=2.0.0")),
    { maxLength: 2 },
  ),
});

const arbScenario = fc.array(arbSpec, { minLength: 2, maxLength: 4 }).map(buildScenario);

describe("solve — end-to-end properties", () => {
  test("agrees with brute force, is deterministic, and yields valid solutions", async () => {
    await fc.assert(
      fc.asyncProperty(arbScenario, async ({ registrySpec, roots }) => {
        const reg = registry(registrySpec);
        const provider = new OfflineProvider(reg, compare);
        const root = rootDeps(roots);

        const r1 = await solve({ rootDeps: root, provider });
        const r2 = await solve({ rootDeps: root, provider });

        // Determinism.
        if (r1.ok !== r2.ok) return false;
        // Soundness + completeness against the exhaustive oracle.
        if (r1.ok !== bruteForceSolvable(reg, root)) return false;
        // A reported solution must actually satisfy every constraint.
        if (r1.ok && !verifySolution(reg, root, r1.solution)) return false;
        return true;
      }),
      { numRuns: 300 },
    );
  });
});
