import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { discoverWorkspace } from "../src/discover.js";

async function makeFixture(layout: Record<string, string>): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "pgws-"));
  for (const [file, content] of Object.entries(layout)) {
    const full = path.join(root, file);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, content);
  }
  return root;
}

describe("discoverWorkspace", () => {
  test("reads packages from pnpm-workspace.yaml", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": "packages:\n  - 'packages/*'\n",
      "packages/a/package.json": JSON.stringify({
        name: "a",
        version: "1.0.0",
        dependencies: { b: "^1.0.0" },
      }),
      "packages/b/package.json": JSON.stringify({ name: "b", version: "1.0.0" }),
    });
    const info = await discoverWorkspace(root);
    expect(info.packages.map((p) => p.name).sort()).toEqual(["a", "b"]);
    const a = info.packages.find((p) => p.name === "a");
    expect(a?.dependencies).toEqual({ b: "^1.0.0" });
  });

  test("reads packages from the npm/yarn workspaces field", async () => {
    const root = await makeFixture({
      "package.json": JSON.stringify({ name: "root", workspaces: ["packages/*"] }),
      "packages/a/package.json": JSON.stringify({ name: "a", version: "1.0.0" }),
    });
    const info = await discoverWorkspace(root);
    expect(info.packages.map((p) => p.name)).toEqual(["a"]);
  });

  test("supports the workspaces.packages object form", async () => {
    const root = await makeFixture({
      "package.json": JSON.stringify({ name: "root", workspaces: { packages: ["pkgs/*"] } }),
      "pkgs/x/package.json": JSON.stringify({ name: "x", version: "2.0.0" }),
    });
    const info = await discoverWorkspace(root);
    expect(info.packages.map((p) => p.name)).toEqual(["x"]);
  });
});

describe("discoverWorkspace patterns", () => {
  const names = async (root: string): Promise<string[]> =>
    (await discoverWorkspace(root)).packages.map((p) => p.name).sort();

  test("a root directory that does not exist is an error", async () => {
    const missing = path.join(tmpdir(), "pgws-does-not-exist-9f3c");
    await expect(discoverWorkspace(missing)).rejects.toThrow(`no such directory: ${missing}`);
  });

  test("an empty directory has no packages", async () => {
    const root = await makeFixture({});
    expect((await discoverWorkspace(root)).packages).toEqual([]);
  });

  test("a flow sequence in pnpm-workspace.yaml", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": `packages: ["packages/*", 'tools/cli'] # comment\n`,
      "packages/a/package.json": JSON.stringify({ name: "a", version: "1.0.0" }),
      "tools/cli/package.json": JSON.stringify({ name: "cli", version: "1.0.0" }),
    });
    expect(await names(root)).toEqual(["a", "cli"]);
  });

  test("a block list with quotes, comments and CRLF line ends", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml":
        '# workspace\r\npackages:\r\n  # apps first\r\n  - "apps/*" # all apps\r\n  - libs/core\r\ncatalog:\r\n  react: ^18.0.0\r\n',
      "apps/web/package.json": JSON.stringify({ name: "web", version: "1.0.0" }),
      "libs/core/package.json": JSON.stringify({ name: "core", version: "1.0.0" }),
    });
    expect(await names(root)).toEqual(["core", "web"]);
  });

  test("dir/** finds nested packages, skipping node_modules, bower_components and dot-directories", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": "packages:\n  - 'apps/**'\n",
      "apps/web/package.json": JSON.stringify({ name: "web", version: "1.0.0" }),
      "apps/group/admin/package.json": JSON.stringify({ name: "admin", version: "1.0.0" }),
      "apps/web/node_modules/dep/package.json": JSON.stringify({ name: "dep", version: "1.0.0" }),
      "apps/.cache/x/package.json": JSON.stringify({ name: "cached", version: "1.0.0" }),
      "apps/old/bower_components/x/package.json": JSON.stringify({
        name: "bower",
        version: "1.0.0",
      }),
      "apps/web/test/fixture/package.json": JSON.stringify({ name: "fixture", version: "1.0.0" }),
    });
    // pnpm 11's workspace reader ignores only node_modules and bower_components, so test/ counts
    expect(await names(root)).toEqual(["admin", "fixture", "web"]);
  });

  test("!pattern excludes directories", async () => {
    const root = await makeFixture({
      "package.json": JSON.stringify({ workspaces: ["apps/*", "!apps/legacy"] }),
      "apps/web/package.json": JSON.stringify({ name: "web", version: "1.0.0" }),
      "apps/legacy/package.json": JSON.stringify({ name: "legacy", version: "1.0.0" }),
    });
    expect(await names(root)).toEqual(["web"]);
  });

  test("!pattern with ** excludes at any depth", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": "packages:\n  - 'packages/**'\n  - '!**/fixtures/**'\n",
      "packages/a/package.json": JSON.stringify({ name: "a", version: "1.0.0" }),
      "packages/a/fixtures/f/package.json": JSON.stringify({ name: "f", version: "1.0.0" }),
    });
    expect(await names(root)).toEqual(["a"]);
  });

  test.each([
    "packages/{a,b}",
    "packages/[ab]",
    "packages/?",
    "packages/a*",
    "packages/**b",
  ])("unsupported glob syntax %s is an error naming the pattern", async (pattern) => {
    const root = await makeFixture({
      "package.json": JSON.stringify({ workspaces: [pattern] }),
    });
    await expect(discoverWorkspace(root)).rejects.toThrow(pattern);
  });

  test("a package without a version is a workspace package at 0.0.0", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": "packages:\n  - 'apps/*'\n",
      "apps/web/package.json": JSON.stringify({ name: "web", private: true }),
    });
    const info = await discoverWorkspace(root);
    expect(info.packages.map((p) => [p.name, p.version])).toEqual([["web", "0.0.0"]]);
  });

  test("a version that is not valid semver becomes 0.0.0", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": "packages:\n  - 'apps/*'\n",
      "apps/a/package.json": JSON.stringify({ name: "a", version: "1.0" }),
      "apps/b/package.json": JSON.stringify({ name: "b", version: 2 }),
      "apps/c/package.json": JSON.stringify({ name: "c", version: "2.0.0-rc.1" }),
    });
    const info = await discoverWorkspace(root);
    const versions = info.packages.map((p) => [p.name, p.version]).sort();
    expect(versions).toEqual([
      ["a", "0.0.0"],
      ["b", "0.0.0"],
      ["c", "2.0.0-rc.1"],
    ]);
  });
});
