import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { check } from "../src/commands.js";

// packages/workspace/test/ -> repo root is three levels up.
const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));

describe("dogfood", () => {
  test("this repository's own workspace is satisfiable", async () => {
    // All prod deps are workspace-internal, so the registry is never consulted.
    const outcome = await check({ rootDir: repoRoot, fetcher: async () => null });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.workspacePackages).toContain("pubgrub-ts");
      expect(outcome.workspacePackages).toContain("pubgrub-ts-semver");
      expect(outcome.workspacePackages).toContain("pubgrub-ts-workspace");
    }
  });
});
