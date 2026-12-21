import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { buildMapGraph, LockfileError } from "../../src/map/lockfile.js";
import type { RegistryConfig } from "../../src/map/npmrc.js";

// packages/workspace/test/map/ -> repo root is four levels up.
const repoRoot = fileURLToPath(new URL("../../../..", import.meta.url));

// npmjs by default; only the @acme scope is mapped to a private registry.
const npmOnly: RegistryConfig = {
  defaultRegistry: "https://registry.npmjs.org/",
  scopes: new Map([["@acme", "https://npm.acme.dev/"]]),
};

const FIXTURE = `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false

importers:

  .:
    dependencies:
      localdir:
        specifier: file:vendor/localdir
        version: file:vendor/localdir
    devDependencies:
      '@types/node':
        specifier: ^25.9.3
        version: 25.9.3
      vitest:
        specifier: ^4.1.8
        version: 4.1.8(vite@8.0.16(esbuild@0.27.7))

  packages/a:
    dependencies:
      '@acme/ui':
        specifier: ^1.0.0
        version: 1.0.0
      cliui:
        specifier: ^8.0.2
        version: 8.0.2
      constructor:
        specifier: ^1.0.0
        version: 1.0.0
      gitdep:
        specifier: github:acme/gitdep#4f2c1e0
        version: 1.0.0
      npmtar:
        specifier: ^1.0.0
        version: 1.0.0
      orphan:
        specifier: ^1.0.0
        version: 1.0.0
      pubgrub-core:
        specifier: workspace:*
        version: link:../core
      shared:
        specifier: link:../../vendor/shared
        version: link:../../vendor/shared
      sshdep:
        specifier: git+ssh://git@github.com/acme/sshdep.git#c0ffee
        version: git+ssh://git@github.com/acme/sshdep.git#c0ffee
      tar:
        specifier: https://cdn.example.com/tar-1.0.0.tgz
        version: 1.0.0
    optionalDependencies:
      fsevents:
        specifier: ^2.3.3
        version: 2.3.3

  packages/core:
    dependencies:
      cyc-a:
        specifier: ^1.0.0
        version: 1.0.0

packages:

  '@acme/ui@1.0.0':
    resolution: {integrity: sha512-acmeUi==}

  '@esbuild/darwin-arm64@0.27.7':
    resolution: {integrity: sha512-5lckdqeuBPlKUwvoCXIgI2D9==}
    engines: {node: '>=18'}
    cpu: [arm64]
    os: [darwin]

  '@types/node@25.9.3':
    resolution: {integrity: sha512-typesNode==}

  cliui@8.0.2:
    resolution: {integrity: sha512-cliui==}
    engines: {node: '>=12'}

  constructor@1.0.0:
    resolution: {integrity: sha512-ctor==}

  cyc-a@1.0.0:
    resolution: {integrity: sha512-cycA==}

  cyc-b@1.0.0:
    resolution: {integrity: sha512-cycB==}

  esbuild@0.27.7:
    resolution: {integrity: sha512-esbuild==}
    engines: {node: '>=18'}
    hasBin: true

  fsevents@2.3.3:
    resolution: {integrity: sha512-fsevents==}
    engines: {node: ^8.16.0 || ^10.6.0 || >=11.0.0}
    os: [darwin]

  gitdep@1.0.0:
    resolution: {commit: 4f2c1e0, repo: https://github.com/acme/gitdep.git, type: git}

  localdir@file:vendor/localdir:
    resolution: {directory: vendor/localdir, type: directory}

  npmtar@1.0.0:
    resolution: {integrity: sha512-npmtar==, tarball: https://registry.npmjs.org/npmtar/-/npmtar-1.0.0.tgz}

  sshdep@git+ssh://git@github.com/acme/sshdep.git#c0ffee:
    resolution: {commit: c0ffee, repo: git+ssh://git@github.com/acme/sshdep.git, type: git}

  string-width@4.2.3:
    resolution: {integrity: sha512-sw4==}
    engines: {node: '>=8'}

  string-width@5.1.2:
    resolution: {integrity: sha512-sw5==}
    engines: {node: '>=12'}

  tar@1.0.0:
    resolution: {tarball: https://cdn.example.com/tar-1.0.0.tgz}

  toString@1.0.0:
    resolution: {integrity: sha512-toString==}

  vite@8.0.16:
    resolution: {integrity: sha512-vite==}
    peerDependencies:
      esbuild: ^0.27.0
    peerDependenciesMeta:
      esbuild:
        optional: true

  vitest@4.1.8:
    resolution: {integrity: sha512-vitest==}
    hasBin: true

snapshots:

  '@acme/ui@1.0.0': {}

  '@esbuild/darwin-arm64@0.27.7':
    optional: true

  '@types/node@25.9.3': {}

  cliui@8.0.2:
    dependencies:
      string-width: 5.1.2
      string-width-cjs: string-width@4.2.3

  constructor@1.0.0:
    dependencies:
      toString: 1.0.0

  cyc-a@1.0.0:
    dependencies:
      cyc-b: 1.0.0

  cyc-b@1.0.0:
    dependencies:
      cyc-a: 1.0.0

  esbuild@0.27.7:
    optionalDependencies:
      '@esbuild/darwin-arm64': 0.27.7

  fsevents@2.3.3:
    optional: true

  gitdep@1.0.0: {}

  localdir@file:vendor/localdir: {}

  npmtar@1.0.0: {}

  orphan@1.0.0: {}

  sshdep@git+ssh://git@github.com/acme/sshdep.git#c0ffee: {}

  string-width@4.2.3: {}

  string-width@5.1.2: {}

  tar@1.0.0: {}

  toString@1.0.0: {}

  vite@8.0.16(esbuild@0.27.7):
    optionalDependencies:
      esbuild: 0.27.7

  vitest@4.1.8(vite@8.0.16(esbuild@0.27.7)):
    dependencies:
      vite: 8.0.16(esbuild@0.27.7)
    transitivePeerDependencies:
      - supports-color
`;

describe("buildMapGraph", () => {
  const { roots, nodes } = buildMapGraph(FIXTURE, npmOnly);

  test("roots include the root importer with dev deps, and workspace links", () => {
    expect(roots.map((r) => r.importer)).toEqual([".", "packages/a", "packages/core"]);
    expect(roots[0]?.deps).toContainEqual({
      id: "vitest@4.1.8(vite@8.0.16(esbuild@0.27.7))",
      name: "vitest",
      kind: "dev",
      specifier: "^4.1.8",
    });
    expect(roots[1]?.deps).toContainEqual(
      expect.objectContaining({ id: "workspace:packages/core", kind: "prod" }),
    );
    expect(roots[1]?.deps).toContainEqual(
      expect.objectContaining({ id: "fsevents@2.3.3", kind: "optional" }),
    );
    expect(nodes["workspace:packages/core"]).toMatchObject({
      name: "pubgrub-core",
      version: "",
      source: "workspace",
      deps: ["cyc-a@1.0.0"],
      requiredBy: ["importer:packages/a"],
    });
  });

  test("a link outside the importers becomes a file node", () => {
    expect(roots[1]?.deps).toContainEqual(
      expect.objectContaining({ id: "link:vendor/shared", name: "shared" }),
    );
    expect(nodes["link:vendor/shared"]).toMatchObject({
      name: "shared",
      version: "",
      source: "file",
      platformSpecific: false,
    });
  });

  test("nested peer suffix: display version stripped, id kept", () => {
    expect(nodes["vitest@4.1.8(vite@8.0.16(esbuild@0.27.7))"]).toMatchObject({
      name: "vitest",
      version: "4.1.8",
      deps: ["vite@8.0.16(esbuild@0.27.7)"],
      requiredBy: ["importer:."],
    });
  });

  test("scoped names and aliases split on the separating @ outside parens", () => {
    expect(nodes["@types/node@25.9.3"]).toMatchObject({ name: "@types/node", version: "25.9.3" });
    // reached via the alias string-width-cjs
    expect(nodes["string-width@4.2.3"]).toMatchObject({
      name: "string-width",
      version: "4.2.3",
      requiredBy: ["cliui@8.0.2"],
    });
    expect(nodes["cliui@8.0.2"]?.deps).toEqual(["string-width@5.1.2", "string-width@4.2.3"]);
    // an "@" inside the version (git+ssh URL) does not move the name/version split
    expect(nodes["sshdep@git+ssh://git@github.com/acme/sshdep.git#c0ffee"]).toMatchObject({
      name: "sshdep",
      version: "git+ssh://git@github.com/acme/sshdep.git#c0ffee",
      source: "git",
    });
  });

  test("sources and platform flags", () => {
    expect(nodes["@esbuild/darwin-arm64@0.27.7"]).toMatchObject({
      source: "npm",
      platformSpecific: true,
    });
    expect(nodes["esbuild@0.27.7"]).toMatchObject({ source: "npm", platformSpecific: false });
    expect(nodes["fsevents@2.3.3"]?.platformSpecific).toBe(true);
    expect(nodes["@acme/ui@1.0.0"]?.source).toBe("registry"); // config maps @acme elsewhere
    expect(nodes["gitdep@1.0.0"]?.source).toBe("git");
    expect(nodes["tar@1.0.0"]?.source).toBe("tarball");
    expect(nodes["npmtar@1.0.0"]?.source).toBe("npm"); // tarball on registry.npmjs.org
    expect(nodes["localdir@file:vendor/localdir"]?.source).toBe("file");
  });

  test("a missing packages entry is classified by name instead of throwing", () => {
    expect(nodes["orphan@1.0.0"]).toMatchObject({ source: "npm", platformSpecific: false });
    const graph = buildMapGraph(
      "lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      '@acme/x':\n        specifier: ^2.0.0\n        version: 2.0.0\n",
      npmOnly,
    );
    expect(graph.nodes["@acme/x@2.0.0"]).toMatchObject({
      name: "@acme/x",
      version: "2.0.0",
      source: "registry",
      deps: [],
      requiredBy: ["importer:."],
    });
  });

  test("requiredBy is the reverse of deps, and cycles terminate", () => {
    expect(nodes["cyc-a@1.0.0"]?.requiredBy).toEqual(expect.arrayContaining(["cyc-b@1.0.0"]));
    expect(nodes["cyc-b@1.0.0"]?.requiredBy).toEqual(expect.arrayContaining(["cyc-a@1.0.0"]));
    for (const node of Object.values(nodes)) {
      for (const child of node.deps) expect(nodes[child]?.requiredBy).toContain(node.id);
      for (const parent of node.requiredBy) {
        if (!parent.startsWith("importer:")) expect(nodes[parent]?.deps).toContain(node.id);
      }
    }
  });

  test("a package named like an Object.prototype member is an ordinary node", () => {
    expect(nodes["constructor@1.0.0"]).toMatchObject({
      name: "constructor",
      version: "1.0.0",
      source: "npm",
      deps: ["toString@1.0.0"],
      requiredBy: ["importer:packages/a"],
    });
    expect(nodes["toString@1.0.0"]?.requiredBy).toEqual(["constructor@1.0.0"]);
    expect("constructor" in nodes).toBe(false);
    expect("toString" in nodes).toBe(false);
  });

  test("non-9.0 lockfile is rejected", () => {
    expect(() => buildMapGraph("lockfileVersion: '6.0'\n", npmOnly)).toThrow(LockfileError);
    expect(() => buildMapGraph("lockfileVersion: '6.0'\n", npmOnly)).toThrow(/6\.0/);
  });

  test("unparseable YAML surfaces as LockfileError", () => {
    expect(() => buildMapGraph("lockfileVersion: '9.0'\nfoo: &anchor x\n", npmOnly)).toThrow(
      LockfileError,
    );
  });

  test("catalog: specifiers resolve through the top-level catalogs section", () => {
    const lock = `lockfileVersion: '9.0'

catalogs:
  default:
    react:
      specifier: ^18.2.0
      version: 18.3.1
  legacy:
    lodash:
      specifier: ~4.17.0
      version: 4.17.21

importers:

  .:
    dependencies:
      react:
        specifier: 'catalog:'
        version: 18.3.1
      lodash:
        specifier: catalog:legacy
        version: 4.17.21
      ghost:
        specifier: catalog:nowhere
        version: 1.0.0
      plain:
        specifier: ^1.0.0
        version: 1.0.0

snapshots:

  react@18.3.1: {}

  lodash@4.17.21: {}

  ghost@1.0.0: {}

  plain@1.0.0: {}
`;
    const deps = buildMapGraph(lock, npmOnly).roots[0]?.deps ?? [];
    const by = (n: string) => deps.find((d) => d.name === n);
    expect(by("react")).toMatchObject({ specifier: "catalog:", catalogSpecifier: "^18.2.0" });
    expect(by("lodash")).toMatchObject({
      specifier: "catalog:legacy",
      catalogSpecifier: "~4.17.0",
    });
    expect(by("ghost")).not.toHaveProperty("catalogSpecifier");
    expect(by("plain")).not.toHaveProperty("catalogSpecifier");
  });

  test("a multi-line deprecated message (block scalar) inside a packages entry", () => {
    const lock = `---
lockfileVersion: '9.0'

importers:

  .:
    dependencies:
      old:
        specifier: ^1.0.0
        version: 1.0.0

packages:

  old@1.0.0:
    resolution: {integrity: "sha512-abc\\u003d"}
    deprecated: |-
      This package is no longer maintained.

      # Not a comment: use new-thing instead.
    engines: {node: '>=8'}

snapshots:

  old@1.0.0: {}
`;
    const { roots, nodes } = buildMapGraph(lock, npmOnly);
    expect(roots[0]?.deps[0]).toMatchObject({ id: "old@1.0.0", name: "old" });
    expect(nodes["old@1.0.0"]?.source).toBe("npm");
  });
});

describe("buildMapGraph dogfood", () => {
  test("this repository's own pnpm-lock.yaml", () => {
    const text = readFileSync(`${repoRoot}pnpm-lock.yaml`, "utf8");
    const { roots, nodes } = buildMapGraph(text, npmOnly);
    const root = roots.find((r) => r.importer === ".");
    expect(root?.deps).toContainEqual(expect.objectContaining({ name: "typescript", kind: "dev" }));
    const ws = roots.find((r) => r.importer === "packages/workspace");
    expect(ws?.deps).toContainEqual(
      expect.objectContaining({ id: "workspace:packages/core", kind: "prod" }),
    );
    expect(nodes["@esbuild/darwin-arm64@0.27.7"]?.platformSpecific).toBe(true);
  });
});
