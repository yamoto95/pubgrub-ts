import { describe, expect, test } from "vitest";
import { MINDMAP_LAYOUT } from "../../src/map/mindmap-layout.js";

interface Item {
  path: string;
  id: string;
  kind: string;
  depth: number;
  row: number;
  parentPath: string | null;
  state: string;
}
interface Layout {
  items: Item[];
  more: { parentPath: string; parentId: string; count: number; depth: number; row: number }[];
  rows: number;
  maxDepth: number;
}
type Fn = (
  rootId: string,
  childrenOf: (id: string) => { id: string; kind: string }[],
  refsOf: (id: string) => number,
  expanded: Set<string>,
  limit: number,
) => Layout;

const layoutMindmap = new Function(`${MINDMAP_LAYOUT}; return layoutMindmap;`)() as Fn;

const run = (
  g: Record<string, string[]>,
  expanded: string[],
  refs: (id: string) => number = () => 0,
  limit = 24,
) =>
  layoutMindmap(
    "r",
    (id) => (g[id] ?? []).map((c) => ({ id: c, kind: "prod" })),
    refs,
    new Set(expanded),
    limit,
  );

describe("layoutMindmap", () => {
  test("root only", () => {
    const out = run({ r: ["a", "b"], a: ["c"], b: [], c: [] }, []);
    expect(out.items.map((i) => i.id)).toEqual(["r", "a", "b"]);
    expect(out.items.map((i) => i.state)).toEqual(["open", "closed", "leaf"]);
    expect(out.items.map((i) => i.row)).toEqual([0.5, 0, 1]);
    expect(out.items[0]).toMatchObject({ path: "r", parentPath: null, kind: "root", depth: 0 });
    expect(out.rows).toBe(2);
    expect(out.maxDepth).toBe(1);
  });

  test("expand child", () => {
    const out = run({ r: ["a", "b"], a: ["c"], b: [], c: [] }, ["r.0"]);
    expect(out.items.map((i) => i.id)).toEqual(["r", "a", "c", "b"]);
    const [, a, c, b] = out.items;
    expect(c).toMatchObject({ depth: 2, row: 0, path: "r.0.0", parentPath: "r.0" });
    expect(a).toMatchObject({ row: 0, state: "open" });
    expect(b?.row).toBe(1);
  });

  test("cap", () => {
    const kids = Array.from({ length: 30 }, (_, i) => `n${i}`);
    const refs = (id: string) => Number(id.slice(1)) % 7;
    const out = run({ r: kids }, [], refs, 24);
    const children = out.items.filter((i) => i.depth === 1);
    expect(children).toHaveLength(24);
    const ranked = kids
      .map((id, i) => ({ id, i }))
      .sort((a, b) => refs(b.id) - refs(a.id) || a.i - b.i)
      .slice(0, 24)
      .sort((a, b) => a.i - b.i)
      .map((x) => x.id);
    expect(children.map((i) => i.id)).toEqual(ranked);
    expect(children.map((i) => i.path)).toEqual(children.map((i) => `r.${i.id.slice(1)}`));
    expect(out.more).toEqual([{ parentPath: "r", parentId: "r", count: 6, depth: 1, row: 24 }]);
    expect(out.rows).toBe(25);
    expect(out.items[0]?.row).toBe(12);
  });

  test("cycle", () => {
    const out = run({ r: ["a"], a: ["b"], b: ["a"] }, ["r.0", "r.0.0", "r.0.0.0"]);
    const last = out.items.find((i) => i.depth === 3);
    expect(last).toMatchObject({ id: "a", state: "repeat" });
    expect(out.items.some((i) => i.depth === 4)).toBe(false);
  });

  test("open elsewhere", () => {
    const out = run({ r: ["a", "b"], a: ["x"], b: ["x"], x: ["y"], y: [] }, [
      "r.0",
      "r.0.0",
      "r.1",
      "r.1.0",
    ]);
    const first = out.items.find((i) => i.path === "r.0.0");
    const second = out.items.find((i) => i.path === "r.1.0");
    expect(first?.state).toBe("open");
    expect(second?.state).toBe("repeat");
    expect(out.items.filter((i) => i.id === "y")).toHaveLength(1);
  });

  test("closed but open later in DFS", () => {
    const g = { r: ["a", "b"], a: ["x"], b: ["x"], x: ["y"], y: ["z"] };
    const out = run(g, ["r.0", "r.1", "r.1.0", "r.1.0.0"]);
    const at = (path: string) => out.items.find((i) => i.path === path);
    expect(at("r.0.0")).toMatchObject({ id: "x", state: "repeat" });
    expect(at("r.1.0")).toMatchObject({ id: "x", state: "open" });
    expect(at("r.1.0.0")).toMatchObject({ id: "y", state: "open" });
  });

  test("ascii and template-safe", () => {
    expect([...MINDMAP_LAYOUT].every((ch) => ch.charCodeAt(0) < 128)).toBe(true);
    expect(MINDMAP_LAYOUT.includes("`")).toBe(false);
    expect(MINDMAP_LAYOUT.includes("${")).toBe(false);
    // Plain template literal: a backslash would be read as an escape, not emitted as-is.
    expect(MINDMAP_LAYOUT.includes("\\")).toBe(false);
  });
});
