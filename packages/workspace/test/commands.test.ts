import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, test } from "vitest";
import { check, explain, plan } from "../src/commands.js";
import type { Fetcher, Packument } from "../src/registry-provider.js";

/** An empty home, no env and a fixed platform: the real user config is never read. */
let isolated: { homeDir: string; env: Record<string, string>; platform: NodeJS.Platform };

beforeAll(async () => {
  isolated = {
    homeDir: await mkdtemp(path.join(tmpdir(), "pgws-cmd-home-")),
    env: {},
    platform: "linux",
  };
});

async function makeFixture(layout: Record<string, string>): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "pgws-cmd-"));
  for (const [file, content] of Object.entries(layout)) {
    const full = path.join(root, file);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, content);
  }
  return root;
}

const fetcherFrom =
  (packuments: Record<string, Packument>): Fetcher =>
  async (pkg) =>
    packuments[pkg] ?? null;

const pnpmRoot = "packages:\n  - 'packages/*'\n";
const pkgJson = (
  name: string,
  version: string,
  dependencies: Record<string, string> = {},
): string => JSON.stringify({ name, version, dependencies });

describe("check", () => {
  test("satisfiable workspace picks the highest external version", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": pnpmRoot,
      "packages/a/package.json": pkgJson("a", "1.0.0", { ext: "^1.0.0" }),
    });
    const fetcher = fetcherFrom({ ext: { versions: { "1.0.0": {}, "1.2.0": {} } } });
    const outcome = await check({ rootDir: root, fetcher, ...isolated });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.solution.get("ext")).toBe("1.2.0");
  });

  test("conflicting external requirements fail with an explanation", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": pnpmRoot,
      "packages/a/package.json": pkgJson("a", "1.0.0", { ext: "^1.0.0" }),
      "packages/b/package.json": pkgJson("b", "1.0.0", { ext: "^2.0.0" }),
    });
    const fetcher = fetcherFrom({ ext: { versions: { "1.0.0": {}, "2.0.0": {} } } });
    const outcome = await check({ rootDir: root, fetcher, ...isolated });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.reason).toBe("no-solution");
      expect(outcome.explanation).toContain("ext");
    }
  });

  test("workspace-internal dependency resolves to the on-disk version", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": pnpmRoot,
      "packages/a/package.json": pkgJson("a", "1.0.0", { b: "^1.0.0" }),
      "packages/b/package.json": pkgJson("b", "1.0.0"),
    });
    const outcome = await check({ rootDir: root, fetcher: fetcherFrom({}), ...isolated });
    expect(outcome.ok).toBe(true);
  });

  test("workspace-internal version mismatch fails", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": pnpmRoot,
      "packages/a/package.json": pkgJson("a", "1.0.0", { b: "^2.0.0" }),
      "packages/b/package.json": pkgJson("b", "1.0.0"),
    });
    const outcome = await check({ rootDir: root, fetcher: fetcherFrom({}), ...isolated });
    expect(outcome.ok).toBe(false);
  });

  test("workspace: protocol is treated as an internal dependency", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": pnpmRoot,
      "packages/a/package.json": pkgJson("a", "1.0.0", { b: "workspace:*" }),
      "packages/b/package.json": pkgJson("b", "1.0.0"),
    });
    const outcome = await check({ rootDir: root, fetcher: fetcherFrom({}), ...isolated });
    expect(outcome.ok).toBe(true);
  });
});

describe("plan", () => {
  test("what-if upgrade within the existing range succeeds", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": pnpmRoot,
      "packages/a/package.json": pkgJson("a", "1.0.0", { ext: "^1.0.0" }),
    });
    const fetcher = fetcherFrom({ ext: { versions: { "1.0.0": {}, "1.2.0": {} } } });
    const outcome = await plan({ rootDir: root, fetcher, ...isolated }, "ext@^1.2.0");
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.solution.get("ext")).toBe("1.2.0");
  });

  test("what-if upgrade to a range no version satisfies reports a blocker", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": pnpmRoot,
      "packages/a/package.json": pkgJson("a", "1.0.0", { ext: "^1.0.0" }),
    });
    const fetcher = fetcherFrom({ ext: { versions: { "1.0.0": {}, "2.0.0": {} } } });
    const outcome = await plan({ rootDir: root, fetcher, ...isolated }, "ext@^3.0.0");
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.explanation).toContain("ext");
  });
});

describe("explain", () => {
  test("reports the resolved version and requirers", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": pnpmRoot,
      "packages/a/package.json": pkgJson("a", "1.0.0", { ext: "^1.0.0" }),
    });
    const fetcher = fetcherFrom({ ext: { versions: { "1.0.0": {} } } });
    const outcome = await explain({ rootDir: root, fetcher, ...isolated }, "ext");
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.message).toContain("1.0.0");
      expect(outcome.message).toContain("a");
    }
  });
});

describe("registry privacy (names not on registry.npmjs.org are never requested)", () => {
  function recording(packuments: Record<string, Packument>): { fetcher: Fetcher; seen: string[] } {
    const seen: string[] = [];
    return {
      seen,
      fetcher: async (pkg) => {
        seen.push(pkg);
        return packuments[pkg] ?? null;
      },
    };
  }

  const corpWorkspace = (extra: Record<string, string>) =>
    makeFixture({
      "pnpm-workspace.yaml": pnpmRoot,
      "packages/a/package.json": pkgJson("a", "1.0.0", {
        "@corp/private-lib": "^1.0.0",
        react: "^18.0.0",
      }),
      ...extra,
    });

  test("check: a scope private in the project .npmrc is not fetched and is reported unchecked", async () => {
    const root = await corpWorkspace({ ".npmrc": "@corp:registry=https://npm.corp.example/\n" });
    const { fetcher, seen } = recording({
      react: { versions: { "18.2.0": { dependencies: { "@corp/hidden": "^1.0.0" } } } },
    });
    const outcome = await check({ rootDir: root, fetcher, ...isolated });
    expect(seen).toEqual(["react"]);
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.solution.get("react")).toBe("18.2.0");
    expect(outcome.unchecked).toEqual(["@corp/hidden", "@corp/private-lib"]);
  });

  test("check: registries in pnpm-workspace.yaml are honoured", async () => {
    const root = await corpWorkspace({
      "pnpm-workspace.yaml": `${pnpmRoot}registries:\n  "@corp": https://npm.corp.example/\n`,
    });
    const { fetcher, seen } = recording({ react: { versions: { "18.2.0": {} } } });
    const outcome = await check({ rootDir: root, fetcher, ...isolated });
    expect(seen).not.toContain("@corp/private-lib");
    expect(outcome.ok).toBe(true);
    expect(outcome.unchecked).toEqual(["@corp/private-lib"]);
  });

  test("the injected homeDir and env are where user settings come from", async () => {
    const root = await corpWorkspace({});
    const home = await makeFixture({ ".npmrc": "@corp:registry=https://npm.corp.example/\n" });
    const viaHome = recording({ react: { versions: { "18.2.0": {} } } });
    await check({
      rootDir: root,
      fetcher: viaHome.fetcher,
      homeDir: home,
      env: {},
      platform: "linux",
    });
    expect(viaHome.seen).toEqual(["react"]);

    const viaEnv = recording({ react: { versions: { "18.2.0": {} } } });
    const outcome = await check({
      rootDir: root,
      fetcher: viaEnv.fetcher,
      ...isolated,
      env: { pnpm_config_registry: "https://mirror.corp/" },
    });
    expect(viaEnv.seen).toEqual([]);
    expect(outcome.unchecked).toEqual(["@corp/private-lib", "react"]);
  });

  test("plan and explain carry unchecked too", async () => {
    const root = await corpWorkspace({ ".npmrc": "@corp:registry=https://npm.corp.example/\n" });
    const { fetcher, seen } = recording({ react: { versions: { "18.2.0": {}, "18.3.0": {} } } });
    const planned = await plan({ rootDir: root, fetcher, ...isolated }, "react@^18.3.0");
    expect(planned.ok).toBe(true);
    expect(planned.unchecked).toEqual(["@corp/private-lib"]);
    const explained = await explain({ rootDir: root, fetcher, ...isolated }, "react");
    expect(explained.ok).toBe(true);
    expect(explained.unchecked).toEqual(["@corp/private-lib"]);
    expect(seen).not.toContain("@corp/private-lib");
  });

  test("plan with a withheld target leaves it out of the solve", async () => {
    const root = await corpWorkspace({ ".npmrc": "@corp:registry=https://npm.corp.example/\n" });
    const { fetcher, seen } = recording({ react: { versions: { "18.2.0": {} } } });
    const outcome = await plan({ rootDir: root, fetcher, ...isolated }, "@corp/x@^2.0.0");
    expect(outcome.ok).toBe(true);
    expect(outcome.unchecked).toEqual(["@corp/private-lib", "@corp/x"]);
    expect(seen).toEqual(["react"]);
  });

  test("a non-npmjs default registry is reported, and every unscoped name is withheld", async () => {
    const root = await corpWorkspace({
      ".npmrc": "registry=https://artifactory.corp.example/api/npm/npm/\n",
    });
    const { fetcher, seen } = recording({ react: { versions: { "18.2.0": {} } } });
    const outcome = await check({ rootDir: root, fetcher, ...isolated });
    expect(seen).toEqual([]);
    expect(outcome.ok).toBe(true);
    expect(outcome.unchecked).toEqual(["@corp/private-lib", "react"]);
    expect(outcome.nonNpmjsDefaultRegistry).toBe("https://artifactory.corp.example/api/npm/npm/");
    const scopedOnly = await corpWorkspace({
      ".npmrc": "@corp:registry=https://npm.corp.example/\n",
    });
    const other = await check({ rootDir: scopedOnly, fetcher, ...isolated });
    expect(other.nonNpmjsDefaultRegistry).toBeNull();
  });

  test("a failed solve also reports unchecked names", async () => {
    const root = await corpWorkspace({ ".npmrc": "@corp:registry=https://npm.corp.example/\n" });
    const outcome = await check({ rootDir: root, fetcher: fetcherFrom({}), ...isolated });
    expect(outcome.ok).toBe(false);
    expect(outcome.unchecked).toEqual(["@corp/private-lib"]);
  });
});

describe("workspace discovery is never a silent success", () => {
  test("a --cwd that does not exist rejects", async () => {
    const missing = path.join(tmpdir(), "pgws-cmd-missing-7a1e");
    await expect(
      check({ rootDir: missing, fetcher: fetcherFrom({}), ...isolated }),
    ).rejects.toThrow(`no such directory: ${missing}`);
  });

  test("no workspace packages: check, plan and explain all fail", async () => {
    const root = await makeFixture({});
    const opts = { rootDir: root, fetcher: fetcherFrom({}), ...isolated };
    const expected = {
      ok: false,
      reason: "no-packages",
      explanation: `no workspace packages found under ${root}`,
      unchecked: [],
      skipped: [],
      nonNpmjsDefaultRegistry: null,
    };
    expect(await check(opts)).toEqual(expected);
    expect(await plan(opts, "react@^19")).toEqual({ ...expected, overridden: [] });
    expect(await explain(opts, "react")).toEqual(expected);
  });

  test("a flow sequence is read", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": `packages: ["packages/*"]\n`,
      "packages/a/package.json": pkgJson("a", "1.0.0", { ext: "^1.0.0" }),
    });
    const fetcher = fetcherFrom({ ext: { versions: { "1.0.0": {} } } });
    const outcome = await check({ rootDir: root, fetcher, ...isolated });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.workspacePackages).toEqual(["a"]);
  });

  test("apps/** finds a nested package, and its bad dependency fails check", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": "packages:\n  - 'apps/**'\n",
      "apps/group/web/package.json": pkgJson("web", "1.0.0", { "no-such-package": "^1.0.0" }),
    });
    const outcome = await check({ rootDir: root, fetcher: fetcherFrom({}), ...isolated });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.explanation).toContain("no-such-package");
  });

  test("!apps/legacy excludes that package from the solve", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": "packages:\n  - 'apps/*'\n  - '!apps/legacy'\n",
      "apps/web/package.json": pkgJson("web", "1.0.0"),
      "apps/legacy/package.json": pkgJson("legacy", "1.0.0", { "no-such-package": "^1.0.0" }),
    });
    const outcome = await check({ rootDir: root, fetcher: fetcherFrom({}), ...isolated });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.workspacePackages).toEqual(["web"]);
  });

  test("packages/{a,b} is rejected", async () => {
    const root = await makeFixture({ "pnpm-workspace.yaml": "packages:\n  - 'packages/{a,b}'\n" });
    await expect(check({ rootDir: root, fetcher: fetcherFrom({}), ...isolated })).rejects.toThrow(
      "packages/{a,b}",
    );
  });

  test("versionless private packages are workspace packages and are never fetched", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": "packages:\n  - 'apps/*'\n  - 'libs/*'\n",
      "apps/app/package.json": JSON.stringify({
        name: "app",
        private: true,
        dependencies: { "internal-utils": "workspace:*" },
      }),
      "libs/internal-utils/package.json": JSON.stringify({ name: "internal-utils", private: true }),
    });
    const seen: string[] = [];
    const fetcher: Fetcher = async (pkg) => {
      seen.push(pkg);
      return null;
    };
    const outcome = await check({ rootDir: root, fetcher, ...isolated });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.workspacePackages.sort()).toEqual(["app", "internal-utils"]);
    expect(seen).not.toContain("internal-utils");
  });
});

describe("plan replaces declared ranges (R4)", () => {
  const reactFetcher = () => fetcherFrom({ react: { versions: { "18.3.1": {}, "19.0.0": {} } } });

  test("plan react@^19 replaces the range a package declares", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": pnpmRoot,
      "packages/a/package.json": pkgJson("a", "1.0.0", { react: "^18.0.0" }),
      "packages/b/package.json": pkgJson("b", "1.0.0"),
    });
    const outcome = await plan(
      { rootDir: root, fetcher: reactFetcher(), ...isolated },
      "react@^19",
    );
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.solution.get("react")).toBe("19.0.0");
      expect(outcome.overridden).toEqual(["a"]);
    }
  });

  test("every package that declares the target is overridden", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": pnpmRoot,
      "packages/b/package.json": pkgJson("b", "1.0.0", { react: "^18.0.0" }),
      "packages/a/package.json": pkgJson("a", "1.0.0", { react: "~18.3.0" }),
    });
    const outcome = await plan(
      { rootDir: root, fetcher: reactFetcher(), ...isolated },
      "react@^19",
    );
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.overridden).toEqual(["a", "b"]);
  });

  test("a target nobody declares is added as a root constraint", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": pnpmRoot,
      "packages/a/package.json": pkgJson("a", "1.0.0"),
    });
    const outcome = await plan(
      { rootDir: root, fetcher: reactFetcher(), ...isolated },
      "react@^18",
    );
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.solution.get("react")).toBe("18.3.1");
      expect(outcome.overridden).toEqual([]);
    }
  });

  test("a transitive requirement can still block the new range", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": pnpmRoot,
      "packages/a/package.json": pkgJson("a", "1.0.0", { react: "^18.0.0", ui: "^1.0.0" }),
    });
    const fetcher = fetcherFrom({
      react: { versions: { "18.3.1": {}, "19.0.0": {} } },
      ui: { versions: { "1.0.0": { dependencies: { react: "^18.0.0" } } } },
    });
    const outcome = await plan({ rootDir: root, fetcher, ...isolated }, "react@^19");
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.explanation).toContain("ui");
  });

  test("a workspace package as the target pins that package", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": pnpmRoot,
      "packages/a/package.json": pkgJson("a", "1.0.0", { b: "^1.0.0" }),
      "packages/b/package.json": pkgJson("b", "1.0.0"),
    });
    const fetcher = fetcherFrom({});
    const same = await plan({ rootDir: root, fetcher, ...isolated }, "b@^1.0.0");
    expect(same.ok).toBe(true);
    if (same.ok) expect(same.overridden).toEqual([]);
    const other = await plan({ rootDir: root, fetcher, ...isolated }, "b@^2.0.0");
    expect(other.ok).toBe(false);
  });
});

describe("specs that are not semver ranges are skipped and reported (not resolved)", () => {
  const unsupported = {
    alias: "npm:react@^18.0.0",
    cat: "catalog:",
    "cat-named": "catalog:react18",
    gh: "github:user/repo",
    local: "file:../local",
    linked: "link:../linked",
    shorthand: "user/repo",
    tagged: "latest",
    tarball: "https://example.com/t.tgz",
  };

  async function skippedWorkspace() {
    return makeFixture({
      "pnpm-workspace.yaml": pnpmRoot,
      "packages/a/package.json": pkgJson("a", "1.0.0", { ...unsupported, ext: "^1.0.0" }),
      "packages/b/package.json": pkgJson("b", "1.0.0", { cat: "catalog:", a: "workspace:foo" }),
    });
  }
  const expected = [
    "a (workspace:foo)",
    "alias (npm:react@^18.0.0)",
    "cat (catalog:)",
    "cat-named (catalog:react18)",
    "gh (github:user/repo)",
    "linked (link:../linked)",
    "local (file:../local)",
    "shorthand (user/repo)",
    "tagged (latest)",
    "tarball (https://example.com/t.tgz)",
  ];

  test("check, plan and explain list them as skipped, sorted and unique, and fetch none", async () => {
    const root = await skippedWorkspace();
    const seen: string[] = [];
    const fetcher: Fetcher = async (pkg) => {
      seen.push(pkg);
      return pkg === "ext" ? { versions: { "1.0.0": {} } } : null;
    };
    const opts = { rootDir: root, fetcher, ...isolated };
    const outcomes = [
      await check(opts),
      await plan(opts, "ext@^1.0.0"),
      await explain(opts, "ext"),
    ];
    for (const outcome of outcomes) {
      expect(outcome.ok).toBe(true);
      expect(outcome.skipped).toEqual(expected);
      expect(outcome.unchecked).toEqual([]);
    }
    expect([...new Set(seen)]).toEqual(["ext"]);
  });

  test("a failed solve still lists skipped specs", async () => {
    const root = await skippedWorkspace();
    const outcome = await check({ rootDir: root, fetcher: fetcherFrom({}), ...isolated });
    expect(outcome.ok).toBe(false);
    expect(outcome.skipped).toEqual(expected);
  });
});

describe("explain wording", () => {
  test("a purely transitive package is not called a root dependency", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": pnpmRoot,
      "packages/a/package.json": pkgJson("a", "1.0.0", { ext: "^1.0.0" }),
    });
    const fetcher = fetcherFrom({
      ext: { versions: { "1.0.0": { dependencies: { deep: "^2.0.0" } } } },
      deep: { versions: { "2.1.0": {} } },
    });
    const opts = { rootDir: root, fetcher, ...isolated };
    const deep = await explain(opts, "deep");
    expect(deep.ok && deep.message).toBe(
      "deep resolves to 2.1.0. (not declared directly by a workspace package)",
    );
    const own = await explain(opts, "a");
    expect(own.ok && own.message).toBe("a resolves to 1.0.0. (a workspace package)");
  });
});

describe("workspace: protocol ranges", () => {
  test("workspace:^ means ^<local version>: in range is ok", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": pnpmRoot,
      "packages/a/package.json": pkgJson("a", "1.0.0", { b: "workspace:^", c: "workspace:~" }),
      "packages/b/package.json": pkgJson("b", "1.4.0"),
      "packages/c/package.json": pkgJson("c", "2.1.3"),
    });
    const outcome = await check({ rootDir: root, fetcher: fetcherFrom({}), ...isolated });
    expect(outcome.ok).toBe(true);
  });

  test("explain lists a workspace:^ dependent under required by", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": pnpmRoot,
      "packages/a/package.json": pkgJson("a", "1.0.0", { b: "workspace:^" }),
      "packages/b/package.json": pkgJson("b", "1.4.0"),
    });
    const outcome = await explain({ rootDir: root, fetcher: fetcherFrom({}), ...isolated }, "b");
    expect(outcome).toEqual({
      ok: true,
      message: "b resolves to 1.4.0. required by: a",
      unchecked: [],
      skipped: [],
      nonNpmjsDefaultRegistry: null,
    });
  });

  test("workspace:^ pins to the local version, so a pinned other version fails", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": pnpmRoot,
      "packages/a/package.json": pkgJson("a", "1.0.0", { b: "workspace:^" }),
      "packages/b/package.json": pkgJson("b", "1.4.0"),
    });
    const outcome = await plan(
      { rootDir: root, fetcher: fetcherFrom({}), ...isolated },
      "b@^2.0.0",
    );
    expect(outcome.ok).toBe(false);
  });

  test.each([
    "workspace:^",
    "workspace:*",
    "workspace:^1.0.0",
  ])("%s naming a package outside the workspace fails, naming both packages", async (spec) => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": `${pnpmRoot}  - '!packages/b'\n`,
      "packages/a/package.json": pkgJson("a", "1.0.0", { b: spec }),
      "packages/b/package.json": pkgJson("b", "1.0.0"),
    });
    const seen: string[] = [];
    const fetcher: Fetcher = async (pkg) => {
      seen.push(pkg);
      return null;
    };
    const opts = { rootDir: root, fetcher, ...isolated };
    const outcomes = [await check(opts), await plan(opts, "x@^1.0.0"), await explain(opts, "b")];
    for (const outcome of outcomes) {
      expect(outcome.ok).toBe(false);
      if (!outcome.ok) {
        expect(outcome.reason).toBe("invalid-workspace");
        expect(outcome.explanation).toContain(`a depends on b (${spec})`);
        expect(outcome.explanation).toContain("b is not a workspace package");
      }
    }
    expect(seen).toEqual([]);
  });

  test("a package whose version is not valid semver is a workspace package at 0.0.0", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": pnpmRoot,
      "packages/a/package.json": pkgJson("a", "1.0", { b: "workspace:*" }),
      "packages/b/package.json": pkgJson("b", ""),
    });
    const outcome = await check({ rootDir: root, fetcher: fetcherFrom({}), ...isolated });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.workspacePackages.sort()).toEqual(["a", "b"]);
      expect(outcome.solution.get("a")).toBe("0.0.0");
    }
  });
});

describe("plan edge cases", () => {
  test("a failed plan still lists the overridden packages", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": pnpmRoot,
      "packages/a/package.json": pkgJson("a", "1.0.0", { react: "^18.0.0" }),
    });
    const fetcher = fetcherFrom({ react: { versions: { "18.3.1": {} } } });
    const outcome = await plan({ rootDir: root, fetcher, ...isolated }, "react@^19");
    expect(outcome.ok).toBe(false);
    expect(outcome.overridden).toEqual(["a"]);
  });

  test.each([
    "react",
    "@scope/react",
    "react@",
  ])("plan %s without a range throws", async (target) => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": pnpmRoot,
      "packages/a/package.json": pkgJson("a", "1.0.0", { react: "^18.0.0" }),
    });
    await expect(
      plan({ rootDir: root, fetcher: fetcherFrom({}), ...isolated }, target),
    ).rejects.toThrow("<pkg>@<range>");
  });
});
