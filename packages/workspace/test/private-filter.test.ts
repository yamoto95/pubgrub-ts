import { describe, expect, test } from "vitest";
import type { RegistryConfig } from "../src/map/npmrc.js";
import { privateFilter } from "../src/private-filter.js";
import type { Fetcher, Packument } from "../src/registry-provider.js";

const corp: RegistryConfig = {
  defaultRegistry: "https://registry.npmjs.org/",
  scopes: new Map([["@corp", "https://npm.corp.example/"]]),
};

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

describe("privateFilter", () => {
  test("never requests a non-public name, strips non-public deps, and records both", async () => {
    const { fetcher, seen } = recording({
      pub: {
        versions: {
          "1.0.0": { dependencies: { "@corp/y": "^1.0.0", other: "^1.0.0" } },
          "2.0.0": {},
        },
      },
      "@corp/x": { versions: { "1.0.0": {} } },
    });
    const filter = privateFilter(fetcher, corp, () => false);

    expect(await filter.fetcher("@corp/x")).toBeNull();
    const pub = await filter.fetcher("pub");

    expect(seen).toEqual(["pub"]);
    expect(pub?.versions["1.0.0"]?.dependencies).toEqual({ other: "^1.0.0" });
    expect(pub?.versions["2.0.0"]).toEqual({});
    expect(filter.unchecked()).toEqual(["@corp/x", "@corp/y"]);
  });

  test("workspace names are never requested, kept as edges, and not reported", async () => {
    const { fetcher, seen } = recording({
      pub: { versions: { "1.0.0": { dependencies: { "@corp/local": "^1.0.0" } } } },
    });
    const filter = privateFilter(fetcher, corp, (name) => name === "@corp/local" || name === "a");

    expect(await filter.fetcher("a")).toBeNull();
    expect(await filter.fetcher("@corp/local")).toBeNull();
    const pub = await filter.fetcher("pub");

    expect(seen).toEqual(["pub"]);
    expect(pub?.versions["1.0.0"]?.dependencies).toEqual({ "@corp/local": "^1.0.0" });
    expect(filter.unchecked()).toEqual([]);
  });

  test("a non-npmjs default registry withholds every unscoped name", async () => {
    const { fetcher, seen } = recording({ react: { versions: { "1.0.0": {} } } });
    const filter = privateFilter(
      fetcher,
      { defaultRegistry: "https://mirror.corp/", scopes: new Map() },
      () => false,
    );
    expect(await filter.fetcher("react")).toBeNull();
    expect(await filter.fetcher("react")).toBeNull();
    expect(seen).toEqual([]);
    expect(filter.unchecked()).toEqual(["react"]);
  });

  test("a version key like __proto__ is copied as data", async () => {
    const versions = JSON.parse('{"__proto__": {"dependencies": {"@corp/z": "1"}}}');
    const filter = privateFilter(
      async () => ({ versions }),
      corp,
      () => false,
    );
    const out = await filter.fetcher("pub");
    expect(Object.keys(out?.versions ?? {})).toEqual(["__proto__"]);
    expect(filter.unchecked()).toEqual(["@corp/z"]);
  });
});
