import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, test, vi } from "vitest";
import { LockfileError } from "../../src/map/lockfile.js";
import { map } from "../../src/map/map.js";

const repoRoot = fileURLToPath(new URL("../../../..", import.meta.url));

const LOCK = `lockfileVersion: '9.0'

importers:

  .:
    dependencies:
      ext:
        specifier: ^1.0.0
        version: 1.0.0

  packages/a:
    dependencies:
      ext:
        specifier: ^1.0.0
        version: 1.0.0
      gone:
        specifier: ^1.0.0
        version: 1.0.0
      same:
        specifier: ^1.0.0
        version: 1.0.0
    devDependencies:
      extra:
        specifier: ^1.0.0
        version: 1.0.0

  packages/b:
    dependencies:
      ext:
        specifier: ^1.0.0
        version: 1.0.0

packages:

  ext@1.0.0:
    resolution: {integrity: sha512-aaa}

  gone@1.0.0:
    resolution: {integrity: sha512-bbb}

  same@1.0.0:
    resolution: {integrity: sha512-ccc}

  extra@1.0.0:
    resolution: {integrity: sha512-ddd}

snapshots:

  ext@1.0.0: {}

  gone@1.0.0: {}

  same@1.0.0: {}

  extra@1.0.0: {}
`;

let fixtureRoot: string;
let emptyHome: string;
let emptyDir: string;

beforeAll(async () => {
  const base = await mkdtemp(path.join(tmpdir(), "pgws-map-"));
  emptyHome = path.join(base, "home");
  emptyDir = path.join(base, "empty");
  fixtureRoot = path.join(base, "proj");
  await mkdir(emptyHome);
  await mkdir(emptyDir);
  await mkdir(path.join(fixtureRoot, "packages/a"), { recursive: true });
  await mkdir(path.join(fixtureRoot, "packages/b"), { recursive: true });
  await writeFile(path.join(fixtureRoot, "pnpm-lock.yaml"), LOCK);
  await writeFile(
    path.join(fixtureRoot, "package.json"),
    JSON.stringify({ name: "root", dependencies: { ext: "^1.0.0" } }),
  );
  await writeFile(
    path.join(fixtureRoot, "packages/a/package.json"),
    JSON.stringify({
      name: "a",
      dependencies: { ext: "^2.0.0", same: "^1.0.0", missing: "^1.0.0" },
      devDependencies: { extra: "^1.0.0" },
    }),
  );
  // packages/b has no package.json
});

describe("map", () => {
  test("offline map never calls the fetcher and marks the model offline", async () => {
    const fetcher = vi.fn(async () => null);
    const m = await map({
      rootDir: fixtureRoot,
      fetcher,
      offline: true,
      homeDir: emptyHome,
      env: {},
    });
    expect(fetcher).not.toHaveBeenCalled();
    expect(m.offline).toBe(true);
    expect(m.explanations).toEqual([]);
    expect(m.icons).toEqual({});
  });

  test("offline map needs no fetcher; otherwise one is required", async () => {
    const m = await map({ rootDir: fixtureRoot, offline: true, homeDir: emptyHome, env: {} });
    expect(m.offline).toBe(true);
    await expect(map({ rootDir: fixtureRoot, homeDir: emptyHome, env: {} })).rejects.toThrow(
      "map needs a fetcher unless it runs offline",
    );
  });

  test("non-offline map consults the fetcher for direct npm deps", async () => {
    const fetcher = vi.fn(async () => ({ versions: { "1.0.0": {} } }));
    const m = await map({ rootDir: fixtureRoot, fetcher, homeDir: emptyHome, env: {} });
    expect(fetcher).toHaveBeenCalled();
    expect(m.offline).toBe(false);
    expect(m.explanations.length).toBeGreaterThan(0);
  });

  test("generatedAt comes from now()", async () => {
    const m = await map({
      rootDir: fixtureRoot,
      fetcher: async () => null,
      offline: true,
      homeDir: emptyHome,
      env: {},
      now: () => new Date("2026-01-02T03:04:05.000Z"),
    });
    expect(m.generatedAt).toBe("2026-01-02T03:04:05.000Z");
  });

  test("drift between package.json and lockfile becomes warnings, not errors", async () => {
    const m = await map({
      rootDir: fixtureRoot,
      fetcher: async () => null,
      offline: true,
      homeDir: emptyHome,
      env: {},
    });
    expect(m.warnings).toContain(
      'packages/a: "ext" is ^2.0.0 in package.json but ^1.0.0 in pnpm-lock.yaml',
    );
    expect(m.warnings).toContain(
      'packages/a: "missing" is in package.json but not in pnpm-lock.yaml',
    );
    expect(m.warnings).toContain('packages/a: "gone" is in pnpm-lock.yaml but not in package.json');
    expect(m.warnings.some((w) => w.includes('"same"'))).toBe(false);
    expect(m.warnings.some((w) => w.includes('"extra"'))).toBe(false);
    expect(m.warnings).toContain("packages/b: package.json could not be read");
    expect(m.warnings.some((w) => w.startsWith(".:"))).toBe(false);
  });

  test("warnings are localized", async () => {
    const m = await map({
      rootDir: fixtureRoot,
      fetcher: async () => null,
      offline: true,
      locale: "ja",
      homeDir: emptyHome,
      env: {},
    });
    expect(m.warnings).toContain(
      'packages/a: "ext" は package.json では ^2.0.0 ですが pnpm-lock.yaml では ^1.0.0 です',
    );
  });

  test("offline together with icons is rejected", async () => {
    const fetcher = async () => null;
    await expect(
      map({
        rootDir: fixtureRoot,
        fetcher,
        offline: true,
        icons: async () => null,
        homeDir: emptyHome,
        env: {},
      }),
    ).rejects.toThrow(/offline.*icons|icons.*offline/);
  });

  test("icons: not given leaves icons empty; given runs the icon step", async () => {
    const get = vi.fn(async () => null);
    const m = await map({
      rootDir: fixtureRoot,
      fetcher: async () => null,
      icons: get,
      homeDir: emptyHome,
      env: {},
    });
    expect(get).toHaveBeenCalled();
    expect(m.icons).toEqual({});
    expect(Object.getPrototypeOf(m.nodes)).toBeNull();
  });

  test("missing pnpm-lock.yaml is an error that mentions npm/yarn are unsupported", async () => {
    const err = await map({
      rootDir: emptyDir,
      fetcher: async () => null,
      homeDir: emptyHome,
      env: {},
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LockfileError);
    expect((err as Error).message).toMatch(/pnpm-lock\.yaml/);
    expect((err as Error).message).toMatch(/npm|yarn/);
  });

  test("registry settings come from the injected env, not process.env", async () => {
    const seen: string[] = [];
    const fetcher = async (p: string) => {
      seen.push(p);
      return { versions: { "1.0.0": {} } };
    };
    const m = await map({
      rootDir: fixtureRoot,
      fetcher,
      homeDir: emptyHome,
      env: { npm_config_registry: "https://mirror.corp/" },
    });
    expect(m.nodes["ext@1.0.0"]?.source).toBe("registry");
    expect(seen).not.toContain("ext");
  });

  test("registries in pnpm-workspace.yaml keep direct and transitive private names local", async () => {
    const root = path.join(emptyDir, "..", "corp");
    await mkdir(root);
    await writeFile(
      path.join(root, "pnpm-workspace.yaml"),
      "packages:\n  - packages/*\nregistries:\n  '@corp': https://npm.corp.example/\n",
    );
    await writeFile(
      path.join(root, "pnpm-lock.yaml"),
      `lockfileVersion: '9.0'

importers:

  .:
    dependencies:
      '@corp/direct-private':
        specifier: ^1.0.0
        version: 1.0.0
      pub:
        specifier: ^1.0.0
        version: 1.0.0

packages:

  '@corp/direct-private@1.0.0':
    resolution: {integrity: sha512-aaa}

  pub@1.0.0:
    resolution: {integrity: sha512-bbb}

snapshots:

  '@corp/direct-private@1.0.0': {}

  pub@1.0.0: {}
`,
    );
    const seen: string[] = [];
    const fetcher = async (p: string) => {
      seen.push(p);
      const deps = { dependencies: { "@corp/hidden-transitive": "^1.0.0" } };
      return p === "pub" ? { versions: { "1.0.0": deps, "1.1.0": deps } } : null;
    };
    const m = await map({ rootDir: root, fetcher, homeDir: emptyHome, env: {} });
    expect(seen).toEqual(["pub"]);
    expect(m.explanations.find((e) => e.name === "pub")).toMatchObject({
      status: "can-raise",
      maxVersion: "1.1.0",
    });
  });

  test("offline map tolerates registry settings it cannot understand", async () => {
    const root = path.join(emptyDir, "..", "corp-odd");
    await mkdir(root);
    await writeFile(path.join(root, "pnpm-workspace.yaml"), "registries: 5\n");
    await writeFile(path.join(root, "pnpm-lock.yaml"), LOCK);
    await expect(
      map({ rootDir: root, fetcher: async () => null, homeDir: emptyHome, env: {} }),
    ).rejects.toThrow(/--offline/);
    const m = await map({
      rootDir: root,
      fetcher: async () => null,
      offline: true,
      homeDir: emptyHome,
      env: {},
    });
    expect(m.nodes["ext@1.0.0"]?.source).toBe("npm");
  });

  test("onProgress reports each importer during the explain phase; the model has no trace", async () => {
    const seen: string[] = [];
    const m = await map({
      rootDir: fixtureRoot,
      fetcher: async () => ({ versions: { "1.0.0": {} } }),
      homeDir: emptyHome,
      env: {},
      onProgress: (p) => seen.push(`${p.importer} ${p.index}/${p.total}`),
    });
    expect(seen).toEqual([". 1/3", "packages/a 2/3", "packages/b 3/3"]);
    expect(JSON.stringify(m)).not.toContain("1/3");

    const offline: string[] = [];
    await map({
      rootDir: fixtureRoot,
      fetcher: async () => null,
      offline: true,
      homeDir: emptyHome,
      env: {},
      onProgress: (p) => offline.push(p.importer),
    });
    expect(offline).toEqual([]);
  });

  test("dogfood: this repository maps offline", async () => {
    const m = await map({
      rootDir: repoRoot,
      fetcher: async () => null,
      offline: true,
      homeDir: emptyHome,
      env: {},
    });
    expect(m.roots.map((r) => r.importer)).toContain(".");
    expect(Object.keys(m.nodes).length).toBeGreaterThan(100);
  });
});
