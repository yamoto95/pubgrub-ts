import { parse, parseRange, type SemVer, type SemverSet } from "pubgrub-ts-semver";
import { describe, expect, test } from "vitest";
import { RegistryProvider } from "../src/registry-provider.js";
import { WorkspaceProvider } from "../src/workspace-provider.js";

const wsMap = (
  entries: Array<[string, string, Record<string, string>]>,
): Map<string, { version: SemVer; deps: ReadonlyMap<string, SemverSet> }> =>
  new Map(
    entries.map(([name, version, deps]) => [
      name,
      {
        version: parse(version),
        deps: new Map(Object.entries(deps).map(([d, r]) => [d, parseRange(r)])),
      },
    ]),
  );

describe("WorkspaceProvider", () => {
  test("workspace packages resolve to their fixed version", async () => {
    const ws = wsMap([["a", "1.0.0", { b: "^1.0.0" }]]);
    const registry = new RegistryProvider(async () => null);
    const provider = new WorkspaceProvider(ws, registry);

    expect(await provider.chooseVersion("a", parseRange("*"))).toEqual(parse("1.0.0"));
    expect(await provider.chooseVersion("a", parseRange("^2.0.0"))).toBe(null);

    const deps = await provider.dependencies("a", parse("1.0.0"));
    expect("unavailable" in deps).toBe(false);
    if (!("unavailable" in deps)) {
      expect(deps.get("b")?.equals(parseRange("^1.0.0"))).toBe(true);
    }
  });

  test("non-workspace packages fall back to the registry", async () => {
    const registry = new RegistryProvider(async (pkg) =>
      pkg === "ext" ? { versions: { "1.0.0": {} } } : null,
    );
    const provider = new WorkspaceProvider(wsMap([]), registry);
    expect(await provider.chooseVersion("ext", parseRange("*"))).toEqual(parse("1.0.0"));
  });
});
