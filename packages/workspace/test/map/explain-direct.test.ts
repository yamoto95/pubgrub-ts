import { describe, expect, test } from "vitest";
import { explainDirectDeps } from "../../src/map/explain-direct.js";
import type { DepKind, MapNode, MapRoot, SourceKind } from "../../src/map/model.js";
import type { RegistryConfig } from "../../src/map/npmrc.js";
import {
  type Fetcher,
  type Packument,
  RegistryUnreachableError,
} from "../../src/registry-provider.js";

const npmOnly: RegistryConfig = {
  defaultRegistry: "https://registry.npmjs.org/",
  scopes: new Map(),
};

const fetcherFrom =
  (packuments: Record<string, Packument>): Fetcher =>
  async (pkg) =>
    packuments[pkg] ?? null;

interface Dep {
  name: string;
  version: string;
  specifier?: string;
  catalogSpecifier?: string;
  source?: SourceKind;
}

function build(deps: Dep[], extraNodes: Dep[] = []) {
  const nodes: Record<string, MapNode> = Object.create(null);
  const mk = (d: Dep): MapNode => {
    const id = `${d.name}@${d.version}`;
    const node: MapNode = {
      id,
      name: d.name,
      version: d.version,
      source: d.source ?? "npm",
      platformSpecific: false,
      deps: [],
      requiredBy: [],
    };
    nodes[id] = node;
    return node;
  };
  const roots: MapRoot[] = [
    {
      importer: ".",
      deps: deps.map((d) => ({
        id: mk(d).id,
        name: d.name,
        kind: "prod" as DepKind,
        specifier: d.specifier ?? `^${d.version}`,
        ...(d.catalogSpecifier !== undefined ? { catalogSpecifier: d.catalogSpecifier } : {}),
      })),
    },
  ];
  for (const d of extraNodes) mk(d);
  return { roots, nodes };
}

const versions = (...vs: string[]): Packument => ({
  versions: Object.fromEntries(vs.map((v) => [v, {}])),
});

describe("explainDirectDeps", () => {
  test("can-raise when a higher version resolves", async () => {
    const { roots, nodes } = build([{ name: "ext", version: "1.0.0", specifier: "^1.0.0" }]);
    const fetcher = fetcherFrom({ ext: versions("1.0.0", "1.5.0", "2.0.0") });
    const [e] = await explainDirectDeps({
      roots,
      nodes,
      fetcher,
      registryConfig: npmOnly,
      locale: "en",
    });
    expect(e).toMatchObject({
      importer: ".",
      name: "ext",
      current: "1.0.0",
      status: "can-raise",
      maxVersion: "2.0.0",
    });
  });

  test("pinned when another direct dep forbids going higher; text has the preface", async () => {
    const { roots, nodes } = build([
      { name: "ext", version: "1.0.0", specifier: "^1.0.0" },
      { name: "other", version: "1.0.0", specifier: "1.0.0" },
    ]);
    const fetcher = fetcherFrom({
      ext: versions("1.0.0", "1.1.0"),
      other: { versions: { "1.0.0": { dependencies: { ext: "<1.1.0" } } } },
    });
    const out = await explainDirectDeps({
      roots,
      nodes,
      fetcher,
      registryConfig: npmOnly,
      locale: "en",
    });
    const e = out.find((x) => x.name === "ext");
    expect(e?.status).toBe("pinned");
    expect(e?.text).toMatch(/^Reasoning assumes one version per package/);
    expect(e?.text).toContain("\n\n");
  });

  test("latest when nothing above current exists", async () => {
    const { roots, nodes } = build([{ name: "ext", version: "2.0.0" }]);
    const fetcher = fetcherFrom({ ext: versions("1.0.0", "2.0.0") });
    const [e] = await explainDirectDeps({
      roots,
      nodes,
      fetcher,
      registryConfig: npmOnly,
      locale: "en",
    });
    expect(e?.status).toBe("latest");
  });

  test("unexplainable when the registry has no data for the package", async () => {
    const { roots, nodes } = build([{ name: "ext", version: "1.0.0" }]);
    const [e] = await explainDirectDeps({
      roots,
      nodes,
      fetcher: async () => null,
      registryConfig: npmOnly,
      locale: "en",
    });
    expect(e?.status).toBe("unexplainable");
    expect(e?.text).toBeTruthy();
  });

  test("unexplainable when the lockfile already holds a higher copy", async () => {
    const { roots, nodes } = build(
      [
        { name: "ext", version: "1.0.0", specifier: "^1.0.0" },
        { name: "other", version: "1.0.0", specifier: "1.0.0" },
      ],
      [{ name: "ext", version: "1.1.0" }],
    );
    const fetcher = fetcherFrom({
      ext: versions("1.0.0", "1.1.0"),
      other: { versions: { "1.0.0": { dependencies: { ext: "<1.1.0" } } } },
    });
    const out = await explainDirectDeps({
      roots,
      nodes,
      fetcher,
      registryConfig: npmOnly,
      locale: "en",
    });
    expect(out.find((x) => x.name === "ext")?.status).toBe("unexplainable");
  });

  test("non-npm sources are never sent to the fetcher", async () => {
    const seen: string[] = [];
    const spy: Fetcher = async (p) => {
      seen.push(p);
      return null;
    };
    const { roots, nodes } = build([
      { name: "@acme/ui", version: "1.0.0", source: "registry" },
      { name: "gitdep", version: "1.0.0", source: "git" },
      { name: "wsdep", version: "", source: "workspace", specifier: "workspace:*" },
      { name: "ext", version: "1.0.0" },
    ]);
    const out = await explainDirectDeps({
      roots,
      nodes,
      fetcher: spy,
      registryConfig: npmOnly,
      locale: "en",
    });
    expect(seen).not.toContain("@acme/ui");
    expect(seen).not.toContain("gitdep");
    expect(seen).not.toContain("wsdep");
    expect(out.find((x) => x.name === "@acme/ui")?.status).toBe("not-applicable");
    expect(out.find((x) => x.name === "gitdep")?.status).toBe("not-applicable");
    expect(out.find((x) => x.name === "wsdep")?.status).toBe("not-applicable");
    expect(out.map((x) => x.name)).toEqual(["@acme/ui", "gitdep", "wsdep", "ext"]);
  });

  test("a fetcher that throws for one package does not abort the others", async () => {
    const { roots, nodes } = build([
      { name: "boom", version: "1.0.0" },
      { name: "ext", version: "1.0.0" },
    ]);
    const fetcher: Fetcher = async (p) => {
      if (p === "boom") throw new Error("network down");
      return versions("1.0.0", "1.2.0");
    };
    const out = await explainDirectDeps({
      roots,
      nodes,
      fetcher,
      registryConfig: npmOnly,
      locale: "en",
    });
    const boom = out.find((x) => x.name === "boom");
    expect(boom?.status).toBe("unexplainable");
    expect(boom?.text).toContain("network down");
    expect(out.find((x) => x.name === "ext")?.status).toBe("can-raise");
  });

  test("ja locale preface", async () => {
    const { roots, nodes } = build([
      { name: "ext", version: "1.0.0", specifier: "^1.0.0" },
      { name: "other", version: "1.0.0", specifier: "1.0.0" },
    ]);
    const fetcher = fetcherFrom({
      ext: versions("1.0.0", "1.1.0"),
      other: { versions: { "1.0.0": { dependencies: { ext: "<1.1.0" } } } },
    });
    const out = await explainDirectDeps({
      roots,
      nodes,
      fetcher,
      registryConfig: npmOnly,
      locale: "ja",
    });
    expect(out.find((x) => x.name === "ext")?.text).toMatch(/^1パッケージ1バージョン/);
  });

  describe("baseline: the importer's declared set needs several copies of a package", () => {
    // a@1 wants shared@^1, b@1 wants shared@^2: pnpm installs both copies, but a
    // one-version solve of the declared set already fails. c is unrelated.
    const conflicting = () => {
      const { roots, nodes } = build([
        { name: "a", version: "1.0.0" },
        { name: "b", version: "1.0.0" },
        { name: "c", version: "1.0.0" },
        { name: "d", version: "2.0.0" },
      ]);
      const fetcher = fetcherFrom({
        a: {
          versions: {
            "1.0.0": { dependencies: { shared: "^1.0.0" } },
            "1.1.0": { dependencies: { shared: "^1.0.0" } },
          },
        },
        b: {
          versions: {
            "1.0.0": { dependencies: { shared: "^2.0.0" } },
            "1.1.0": { dependencies: { shared: "^2.0.0" } },
          },
        },
        c: versions("1.0.0", "2.0.0"),
        d: versions("1.0.0", "2.0.0"),
        shared: versions("1.0.0", "2.0.0"),
      });
      return { roots, nodes, fetcher };
    };

    test("no dep is pinned; non-latest deps are unexplainable with the baseline as context", async () => {
      const out = await explainDirectDeps({
        ...conflicting(),
        registryConfig: npmOnly,
        locale: "en",
      });
      const by = (n: string) => out.find((x) => x.name === n);
      expect(by("c")?.status).toBe("unexplainable");
      expect(out.some((x) => x.status === "pinned")).toBe(false);
      for (const n of ["a", "b", "c"]) {
        expect(by(n)?.status).toBe("unexplainable");
        expect(by(n)?.text).toMatch(/several copies/);
        expect(by(n)?.text).toContain("shared");
      }
      expect(by("d")?.status).toBe("latest");
    });

    test("the baseline text is localized", async () => {
      const out = await explainDirectDeps({
        ...conflicting(),
        registryConfig: npmOnly,
        locale: "ja",
      });
      expect(out.find((x) => x.name === "c")?.text).toMatch(/複数/);
    });

    test("a solvable baseline still lets an unrelated dep raise", async () => {
      const { roots, nodes } = build([
        { name: "a", version: "1.0.0" },
        { name: "c", version: "1.0.0" },
      ]);
      const fetcher = fetcherFrom({
        a: { versions: { "1.0.0": { dependencies: { shared: "^1.0.0" } } } },
        c: versions("1.0.0", "2.0.0"),
        shared: versions("1.0.0", "2.0.0"),
      });
      const out = await explainDirectDeps({
        roots,
        nodes,
        fetcher,
        registryConfig: npmOnly,
        locale: "en",
      });
      expect(out.find((x) => x.name === "c")).toMatchObject({
        status: "can-raise",
        maxVersion: "2.0.0",
      });
    });
  });

  test("an unreachable registry reads as such, not as a failed lookup (en + ja)", async () => {
    // "direct" fails on its own lookup; "ext" fails inside the solve, wrapped in a ProviderError.
    const { roots, nodes } = build([
      { name: "direct", version: "1.0.0" },
      { name: "ext", version: "1.0.0" },
    ]);
    const fetcher: Fetcher = async (p) => {
      if (p === "ext")
        return { versions: { "1.0.0": {}, "1.2.0": { dependencies: { far: "^1" } } } };
      throw new RegistryUnreachableError(p, "HTTP 503");
    };
    const expected = {
      en: "The registry could not be reached for direct: HTTP 503",
      ja: "direct についてレジストリに接続できませんでした: HTTP 503",
    } as const;
    for (const locale of ["en", "ja"] as const) {
      const out = await explainDirectDeps({
        roots,
        nodes,
        fetcher,
        registryConfig: npmOnly,
        locale,
      });
      for (const name of ["direct", "ext"]) {
        expect(out.find((x) => x.name === name)).toMatchObject({
          status: "unexplainable",
          text: expected[locale],
        });
      }
    }
  });

  test("a partial outage marks the other deps it affects instead of solving without it", async () => {
    // Reachable, `b@1.0.0` holds `a` at 1.0.0, so `a` is pinned. With `b` unreachable, `a`
    // must not become a confident can-raise from a solve that silently left `b` out.
    const { roots, nodes } = build([
      { name: "a", version: "1.0.0" },
      { name: "b", version: "1.0.0" },
    ]);
    const registry = fetcherFrom({
      a: versions("1.0.0", "1.1.0"),
      b: { versions: { "1.0.0": { dependencies: { a: "1.0.0" } } } },
    });
    const run = (fetcher: Fetcher) =>
      explainDirectDeps({ roots, nodes, fetcher, registryConfig: npmOnly, locale: "en" });
    const reachable = await run(registry);
    expect(reachable.find((x) => x.name === "a")?.status).toBe("pinned");

    const out = await run(async (p) => {
      if (p === "b") throw new RegistryUnreachableError(p, "HTTP 429");
      return registry(p);
    });
    for (const name of ["a", "b"]) {
      expect(out.find((x) => x.name === name)).toMatchObject({
        status: "unexplainable",
        text: "The registry could not be reached for b: HTTP 429",
      });
    }
  });

  test("not-applicable and unexplainable texts are localized", async () => {
    const { roots, nodes } = build(
      [
        { name: "gitdep", version: "1.0.0", source: "git" },
        { name: "odd", version: "1.0.0", specifier: "npm:other@^1.0.0" },
        { name: "nodata", version: "1.0.0" },
        { name: "boom", version: "1.0.0" },
        { name: "ext", version: "1.0.0", specifier: "^1.0.0" },
        { name: "other", version: "1.0.0", specifier: "1.0.0" },
      ],
      [{ name: "ext", version: "1.1.0" }],
    );
    const fetcher: Fetcher = async (p) => {
      if (p === "boom") throw new Error("network down");
      if (p === "ext") return versions("1.0.0", "1.1.0");
      if (p === "other") return { versions: { "1.0.0": { dependencies: { ext: "<1.1.0" } } } };
      return null;
    };
    const out = await explainDirectDeps({
      roots,
      nodes,
      fetcher,
      registryConfig: npmOnly,
      locale: "ja",
    });
    const jaText = /[\u3040-\u30ff\u4e00-\u9fff]/;
    for (const n of ["gitdep", "odd", "nodata", "boom", "ext"]) {
      const e = out.find((x) => x.name === n);
      expect(e?.status === "not-applicable" || e?.status === "unexplainable").toBe(true);
      expect(e?.text).toMatch(jaText);
    }
    expect(out.find((x) => x.name === "boom")?.text).toContain("network down");
  });

  test("catalog specifiers are explained through the resolved catalog range", async () => {
    const { roots, nodes } = build([
      { name: "ext", version: "1.0.0", specifier: "catalog:", catalogSpecifier: "^1.0.0" },
      { name: "loose", version: "1.0.0", specifier: "catalog:missing" },
    ]);
    const fetcher = fetcherFrom({ ext: versions("1.0.0", "2.0.0"), loose: versions("1.0.0") });
    const out = await explainDirectDeps({
      roots,
      nodes,
      fetcher,
      registryConfig: npmOnly,
      locale: "en",
    });
    expect(out.find((x) => x.name === "ext")).toMatchObject({
      status: "can-raise",
      maxVersion: "2.0.0",
    });
    expect(out.find((x) => x.name === "loose")?.status).toBe("not-applicable");
  });

  test("onProgress is called once per importer", async () => {
    const { roots, nodes } = build([{ name: "ext", version: "1.0.0" }]);
    const two = [...roots, { importer: "packages/x", deps: [] }];
    const seen: unknown[] = [];
    await explainDirectDeps({
      roots: two,
      nodes,
      fetcher: fetcherFrom({ ext: versions("1.0.0") }),
      registryConfig: npmOnly,
      locale: "en",
      onProgress: (p) => seen.push(p),
    });
    expect(seen).toEqual([
      { importer: ".", index: 1, total: 2 },
      { importer: "packages/x", index: 2, total: 2 },
    ]);
  });

  describe("transitive names that are not npm-fetchable are never requested", () => {
    test("a scope mapped to a private registry", async () => {
      const seen: string[] = [];
      const fetcher: Fetcher = async (p) => {
        seen.push(p);
        if (p === "pub") {
          return {
            versions: {
              "1.0.0": { dependencies: { "@corp/x": "^1.0.0" } },
              "1.1.0": { dependencies: { "@corp/x": "^1.0.0" } },
            },
          };
        }
        if (p === "@corp/x") return versions("1.0.0");
        return null;
      };
      const { roots, nodes } = build([{ name: "pub", version: "1.0.0" }]);
      const corp: RegistryConfig = {
        defaultRegistry: "https://registry.npmjs.org/",
        scopes: new Map([["@corp", "https://npm.corp.example/"]]),
      };
      const out = await explainDirectDeps({
        roots,
        nodes,
        fetcher,
        registryConfig: corp,
        locale: "en",
      });
      expect(seen).toContain("pub");
      expect(seen).not.toContain("@corp/x");
      // The edge to the withheld name is dropped, so the solve is not sunk by it.
      expect(out[0]).toMatchObject({ status: "can-raise", maxVersion: "1.1.0" });
    });

    test("the headline names only what that importer's baseline failure mentions", async () => {
      const pubDeps = { dependencies: { gitonly: "^1.0.0" } };
      const fetcher = fetcherFrom({
        pub: { versions: { "1.0.0": pubDeps, "1.1.0": pubDeps } },
        a: { versions: { "1.0.0": { dependencies: { shared: "^1.0.0" } } } },
        b: { versions: { "1.0.0": { dependencies: { shared: "^2.0.0" } } } },
        c: versions("1.0.0", "2.0.0"),
        shared: versions("1.0.0", "2.0.0"),
      });
      const withheld = build(
        [
          { name: "pub", version: "1.0.0" },
          { name: "c", version: "1.0.0" },
        ],
        [{ name: "gitonly", version: "1.0.0", source: "git" }],
      );
      const copies = build([
        { name: "a", version: "1.0.0" },
        { name: "b", version: "1.0.0" },
        { name: "c", version: "1.0.0" },
      ]);
      const roots = [
        { ...(withheld.roots[0] as MapRoot), importer: "packages/w" },
        { ...(copies.roots[0] as MapRoot), importer: "packages/x" },
      ];
      const out = await explainDirectDeps({
        roots,
        nodes: { ...withheld.nodes, ...copies.nodes },
        fetcher,
        registryConfig: npmOnly,
        locale: "en",
      });
      const c = (importer: string) => out.find((x) => x.importer === importer && x.name === "c");
      expect(c("packages/w")?.text).toMatch(/^A dependency .* could not be checked: gitonly\./);
      expect(c("packages/x")?.text).toMatch(/^This importer needs several copies/);
    });

    test("a failing baseline with withheld names says so instead of 'several copies'", async () => {
      const deps = { dependencies: { gitonly: "^1.0.0" } };
      const fetcher = fetcherFrom({
        pub: { versions: { "1.0.0": deps, "1.1.0": deps } },
        c: versions("1.0.0", "2.0.0"),
      });
      const { roots, nodes } = build(
        [
          { name: "pub", version: "1.0.0" },
          { name: "c", version: "1.0.0" },
        ],
        [{ name: "gitonly", version: "1.0.0", source: "git" }],
      );
      for (const [locale, re] of [
        ["en", /^A dependency that is not on registry\.npmjs\.org could not be checked: gitonly\./],
        ["ja", /^registry\.npmjs\.org にない依存を確認できませんでした: gitonly。/],
      ] as const) {
        const out = await explainDirectDeps({
          roots,
          nodes,
          fetcher,
          registryConfig: npmOnly,
          locale,
        });
        const c = out.find((x) => x.name === "c");
        expect(c?.status).toBe("unexplainable");
        expect(c?.text).toMatch(re);
        expect(c?.text).not.toMatch(/several copies|複数コピー/);
        expect(c?.text).toContain("gitonly");
      }
    });

    test("a non-npm default registry, and a name whose every lockfile node is non-npm", async () => {
      const seen: string[] = [];
      const fetcher: Fetcher = async (p) => {
        seen.push(p);
        const deps = { dependencies: { gitonly: "^1.0.0", other: "^1.0.0" } };
        return p === "pub" ? { versions: { "1.0.0": deps, "1.1.0": deps } } : versions("1.0.0");
      };
      const { roots, nodes } = build(
        [{ name: "pub", version: "1.0.0" }],
        [{ name: "gitonly", version: "1.0.0", source: "git" }],
      );
      await explainDirectDeps({ roots, nodes, fetcher, registryConfig: npmOnly, locale: "en" });
      expect(seen).not.toContain("gitonly");
      expect(seen).toContain("other");

      const mirrorSeen: string[] = [];
      await explainDirectDeps({
        roots,
        nodes,
        fetcher: async (p) => {
          mirrorSeen.push(p);
          return versions("1.0.0", "2.0.0");
        },
        registryConfig: { defaultRegistry: "https://mirror.corp/", scopes: new Map() },
        locale: "en",
      });
      expect(mirrorSeen).toEqual([]);
    });
  });
});
