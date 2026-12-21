/**
 * Browser-side mind-map layout, kept as source text so the report's UI script can embed it.
 * Pure: the same input always yields the same rows. ASCII only, no backtick and no dollar-brace,
 * because it is spliced into a template literal whose CSP hash must stay stable.
 */
export const MINDMAP_LAYOUT: string = `
function layoutMindmap(rootId, childrenOf, refsOf, expanded, limit) {
  const items = [];
  const more = [];
  const openIds = new Set([rootId]);
  let nextRow = 0;
  let maxDepth = 0;

  function cap(list) {
    if (list.length <= limit) return { kept: list.map((c, i) => ({ c, i })), hidden: 0 };
    const ranked = list
      .map((c, i) => ({ c, i }))
      .sort((a, b) => refsOf(b.c.id) - refsOf(a.c.id) || a.i - b.i);
    const keep = new Set(ranked.slice(0, limit).map((r) => r.i));
    return {
      kept: list.map((c, i) => ({ c, i })).filter((r) => keep.has(r.i)),
      hidden: list.length - limit,
    };
  }

  function visit(path, id, kind, depth, parentPath, ancestors, isRoot) {
    const item = { path, id, kind, depth, row: 0, parentPath, state: "leaf" };
    items.push(item);
    if (depth > maxDepth) maxDepth = depth;
    const list = childrenOf(id);
    if (!isRoot && list.length > 0 && (ancestors.has(id) || openIds.has(id))) {
      item.state = "repeat";
      item.row = nextRow++;
      return item;
    }
    if (list.length === 0) {
      item.row = nextRow++;
      return item;
    }
    if (!isRoot && !expanded.has(path)) {
      item.state = "closed";
      item.row = nextRow++;
      return item;
    }
    item.state = "open";
    openIds.add(id);
    const chain = new Set(ancestors);
    chain.add(id);
    const capped = cap(list);
    let firstRow = 0;
    let lastRow = 0;
    capped.kept.forEach((r, n) => {
      const child = r.c;
      const ci = visit(path + "." + r.i, child.id, child.kind, depth + 1, path, chain, false);
      if (n === 0) firstRow = ci.row;
      lastRow = ci.row;
    });
    if (capped.hidden > 0) {
      const m = { parentPath: path, parentId: id, count: capped.hidden, depth: depth + 1, row: nextRow++ };
      more.push(m);
      if (depth + 1 > maxDepth) maxDepth = depth + 1;
      lastRow = m.row;
    }
    item.row = (firstRow + lastRow) / 2;
    return item;
  }

  visit("r", rootId, "root", 0, null, new Set(), true);
  // A copy seen before the open one in DFS order was drawn closed; it must not open too.
  for (const it of items) if (it.state === "closed" && openIds.has(it.id)) it.state = "repeat";
  return { items, more, rows: nextRow, maxDepth };
}
`;
