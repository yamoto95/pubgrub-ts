import { describe, expect, test } from "vitest";
import { fetchIcons, githubOwnerFromRepository, type HttpGet } from "../../src/map/icons.js";
import type { MapNode, SourceKind } from "../../src/map/model.js";

function node(name: string, version: string, source: SourceKind): MapNode {
  return {
    id: `${name}@${version}`,
    name,
    version,
    source,
    platformSpecific: false,
    deps: [],
    requiredBy: [],
  };
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 1, 2, 3];
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 1, 2];
const WEBP = [0x52, 0x49, 0x46, 0x46, 9, 9, 9, 9, 0x57, 0x45, 0x42, 0x50, 1];
const bytes = (a: number[]) => new Uint8Array(a);
const json = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));

describe("githubOwnerFromRepository", () => {
  test.each([
    ["git+https://github.com/vitest-dev/vitest.git", "vitest-dev"],
    ["https://github.com/o/r", "o"],
    ["git://github.com/o/r.git", "o"],
    ["ssh://git@github.com/o/r.git", "o"],
    [{ type: "git", url: "git@github.com:microsoft/TypeScript.git" }, "microsoft"],
    ["github:sindresorhus/chalk", "sindresorhus"],
    ["npm/node-semver", "npm"],
    ["https://gitlab.com/a/b", null],
    ["https://github.com/../../evil/x", null],
    ["https://github.com/a_b/x", null],
    ["a/b/c", null],
    [42, null],
    [{ url: 1 }, null],
    [null, null],
  ])("githubOwnerFromRepository(%j) = %s", (repo, owner) => {
    expect(githubOwnerFromRepository(repo)).toBe(owner);
  });
});

describe("fetchIcons", () => {
  test("non-npm nodes are never looked up", async () => {
    const urls: string[] = [];
    const get: HttpGet = async (u) => {
      urls.push(u);
      return null;
    };
    await fetchIcons(
      { a: node("@acme/ui", "1.0.0", "registry"), b: node("gitdep", "1.0.0", "git") },
      get,
    );
    expect(urls).toEqual([]);
  });

  function setup(avatar: { contentType: string | null; body: Uint8Array; status?: number }) {
    const urls: string[] = [];
    let avatarCalls = 0;
    const get: HttpGet = async (u) => {
      urls.push(u);
      if (u.startsWith("https://registry.npmjs.org/")) {
        return {
          status: 200,
          contentType: "application/json",
          body: json({ repository: "github:vitest-dev/x", name: "ignored" }),
        };
      }
      avatarCalls++;
      return { status: avatar.status ?? 200, contentType: avatar.contentType, body: avatar.body };
    };
    const nodes: Record<string, MapNode> = Object.create(null);
    nodes.a = node("@vitest/a", "1.0.0", "npm");
    nodes.b = node("vitest", "2.0.0", "npm");
    return { get, nodes, urls, calls: () => avatarCalls };
  }

  test("one avatar fetch per owner, embedded as a data URI with the sniffed MIME", async () => {
    const s = setup({ contentType: "image/png; charset=x", body: bytes(PNG) });
    const out = await fetchIcons(s.nodes, s.get);
    expect(s.calls()).toBe(1);
    expect(out.icons["vitest-dev"]).toBe(
      `data:image/png;base64,${Buffer.from(PNG).toString("base64")}`,
    );
    expect(out.nodes.a?.iconOwner).toBe("vitest-dev");
    expect(out.nodes.b?.iconOwner).toBe("vitest-dev");
    expect(s.nodes.a?.iconOwner).toBeUndefined();
    expect(Object.getPrototypeOf(out.nodes)).toBe(null);
    expect(Object.getPrototypeOf(out.icons)).toBe(null);
    expect(s.urls).toContain("https://registry.npmjs.org/@vitest%2Fa/1.0.0");
    expect(s.urls).toContain("https://registry.npmjs.org/vitest/2.0.0");
    expect(s.urls).toContain("https://avatars.githubusercontent.com/vitest-dev?s=64");
  });

  test.each([
    ["image/jpeg", JPEG, "image/jpeg"],
    ["image/webp", WEBP, "image/webp"],
  ])("accepts %s", async (ct, body, mime) => {
    const s = setup({ contentType: ct, body: bytes(body) });
    const out = await fetchIcons(s.nodes, s.get);
    expect(out.icons["vitest-dev"]).toMatch(new RegExp(`^data:${mime};base64,`));
  });

  test.each([
    ["SVG content type", "image/svg+xml", new TextEncoder().encode("<svg></svg>"), 200],
    ["PNG type with svg body", "image/png", new TextEncoder().encode("<svg xmlns=''/>"), 200],
    ["over 64KB", "image/png", bytes([...PNG, ...new Array(65537 - PNG.length).fill(0)]), 200],
    ["non-200", "image/png", bytes(PNG), 404],
    ["null content type", null, bytes(PNG), 200],
  ])("rejects %s", async (_n, ct, body, status) => {
    const s = setup({ contentType: ct, body, status });
    const out = await fetchIcons(s.nodes, s.get);
    expect(out.icons["vitest-dev"]).toBeUndefined();
    expect(Object.keys(out.icons)).toEqual([]);
  });

  test("accepts exactly 65536 bytes", async () => {
    const body = bytes([...PNG, ...new Array(65536 - PNG.length).fill(0)]);
    const s = setup({ contentType: "image/png", body });
    const out = await fetchIcons(s.nodes, s.get);
    expect(out.icons["vitest-dev"]).toBeDefined();
  });

  test("failures skip only that node", async () => {
    const get: HttpGet = async (u) => {
      if (u.endsWith("/bad/1.0.0")) throw new Error("boom");
      if (u.endsWith("/nul/1.0.0")) return null;
      if (u.endsWith("/notjson/1.0.0")) {
        return { status: 200, contentType: null, body: new TextEncoder().encode("{") };
      }
      if (u.endsWith("/404/1.0.0")) {
        return { status: 404, contentType: null, body: json({ repository: "github:x/y" }) };
      }
      if (u.startsWith("https://avatars")) return null;
      return { status: 200, contentType: "application/json", body: json({ repository: "o/r" }) };
    };
    const nodes: Record<string, MapNode> = {};
    for (const n of ["bad", "nul", "notjson", "404", "ok"]) nodes[n] = node(n, "1.0.0", "npm");
    const out = await fetchIcons(nodes, async (u) => get(u));
    expect(out.nodes.ok?.iconOwner).toBe("o");
    for (const n of ["bad", "nul", "notjson", "404"]) {
      expect(out.nodes[n]?.iconOwner).toBeUndefined();
    }
  });

  test("never exceeds 8 concurrent requests", async () => {
    let active = 0;
    let max = 0;
    const get: HttpGet = async () => {
      active++;
      max = Math.max(max, active);
      await new Promise((r) => setTimeout(r, 2));
      active--;
      return null;
    };
    const nodes: Record<string, MapNode> = {};
    for (let i = 0; i < 40; i++) nodes[`n${i}`] = node(`p${i}`, "1.0.0", "npm");
    await fetchIcons(nodes, get);
    expect(max).toBeLessThanOrEqual(8);
    expect(max).toBeGreaterThan(1);
  });

  test("one manifest request per name+version, shared by peer variants", async () => {
    const urls: string[] = [];
    const get: HttpGet = async (u) => {
      urls.push(u);
      if (u.startsWith("https://avatars")) return null;
      return { status: 200, contentType: null, body: json({ repository: "o/r" }) };
    };
    const nodes: Record<string, MapNode> = {
      a: { ...node("foo", "1.0.0", "npm"), id: "foo@1.0.0(a@1)" },
      b: { ...node("foo", "1.0.0", "npm"), id: "foo@1.0.0(a@2)" },
    };
    const out = await fetchIcons(nodes, get);
    expect(urls.filter((u) => u.startsWith("https://registry")).length).toBe(1);
    expect(out.nodes.a?.iconOwner).toBe("o");
    expect(out.nodes.b?.iconOwner).toBe("o");
  });

  test("icons keys are sorted even when avatars resolve in reverse order", async () => {
    const get: HttpGet = async (u) => {
      if (u.startsWith("https://registry")) {
        const owner = u.includes("/zed/") ? "zed" : u.includes("/mid/") ? "mid" : "abe";
        return { status: 200, contentType: null, body: json({ repository: `${owner}/r` }) };
      }
      const delay = u.includes("/abe?") ? 20 : u.includes("/mid?") ? 10 : 0;
      await new Promise((r) => setTimeout(r, delay));
      return { status: 200, contentType: "image/png", body: bytes(PNG) };
    };
    const nodes: Record<string, MapNode> = {};
    for (const n of ["zed", "mid", "abe"]) nodes[n] = node(n, "1.0.0", "npm");
    const out = await fetchIcons(nodes, get);
    expect(Object.keys(out.icons)).toEqual(["abe", "mid", "zed"]);
  });

  test("names or versions of . and .. make no request", async () => {
    const urls: string[] = [];
    const get: HttpGet = async (u) => {
      urls.push(u);
      return null;
    };
    await fetchIcons(
      {
        a: node(".", "1.0.0", "npm"),
        b: node("x", "..", "npm"),
        c: node("..", "1.0.0", "npm"),
        d: node("x", ".", "npm"),
      },
      get,
    );
    expect(urls).toEqual([]);
  });
});
