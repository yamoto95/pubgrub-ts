import { createHash } from "node:crypto";
import { MINDMAP_LAYOUT } from "./mindmap-layout.js";
import type { MapModel } from "./model.js";

/** Only base64 raster images survive into the page (mirrors the check in the browser script). */
const ICON_DATA_URI = /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

const LABELS = {
  en: {
    title: "Dependency map",
    generatedAt: "Generated {t}",
    search: "Search packages",
    count: "{n} packages ({m} with multiple versions)",
    view_tree: "Tree",
    view_list: "List",
    view_mindmap: "Mind map",
    warnings: "Warnings",
    offline: "No solver explanations (--offline)",
    rootImporter: ". (root)",
    kind_dev: "dev",
    kind_optional: "optional",
    source_registry: "other registry",
    source_git: "git",
    source_tarball: "tarball",
    source_file: "file",
    source_workspace: "workspace",
    platform: "platform-specific",
    otherPlaces: "other places: {n}",
    cycle: "(cycle)",
    versions: "{n} versions",
    noMatches: "No matching packages",
    filteredBy: "Filtered: {x}",
    clearFilter: "Clear",
    depsOf: "dependencies of {x}",
    moreDeps: "{n} more (show in list)",
    repeatMark: "↻",
    repeatTitle: "Shown elsewhere in this map",
    back: "Back",
    importer: "Importer",
    selectHint: "Select a package to see why it is here.",
    requiredBy: "Required by",
    noChains: "No path to an importer found.",
    moreChains: "and {n} more",
    moreChainsAtLeast: "and at least {n} more",
    explanation: "Can it go higher? (direct dependency)",
    canRaise: "Can be raised up to {x}",
    premise: "Reasoning assumes one version per package and ignores peer dependencies.",
    latest: "Already the latest",
    noExplanation: "No explanation available.",
    directDeps: "direct dependencies: {n}",
    caretClosed: "▸",
    caretOpen: "▾",
    ellipsis: "…",
    chainSep: "›",
  },
  ja: {
    title: "依存関係マップ",
    generatedAt: "生成: {t}",
    search: "パッケージを検索",
    count: "{n} packages（うち複数バージョン {m}）",
    view_tree: "ツリー",
    view_list: "一覧",
    view_mindmap: "マインドマップ",
    warnings: "警告",
    offline: "ソルバ説明なし（--offline）",
    rootImporter: ". (root)",
    kind_dev: "dev",
    kind_optional: "optional",
    source_registry: "別レジストリ",
    source_git: "git",
    source_tarball: "tarball",
    source_file: "file",
    source_workspace: "workspace",
    platform: "プラットフォーム別",
    otherPlaces: "他 {n} 箇所",
    cycle: "（循環）",
    versions: "{n} バージョン",
    noMatches: "該当するパッケージはありません",
    filteredBy: "絞り込み: {x}",
    clearFilter: "解除",
    depsOf: "{x} の依存",
    moreDeps: "ほか {n} 個（一覧で表示）",
    repeatMark: "↻",
    repeatTitle: "このマップの別の場所に出ています",
    back: "戻る",
    importer: "importer",
    selectHint: "パッケージを選ぶと、なぜ入っているかを表示します。",
    requiredBy: "要求元",
    noChains: "importer までの経路が見つかりません。",
    moreChains: "ほか {n} 本",
    moreChainsAtLeast: "ほか {n} 本以上",
    explanation: "上げられるか（直接依存）",
    canRaise: "{x} まで上げられます",
    premise: "1パッケージ1バージョン・peer 依存を考慮しない前提での推論です。",
    latest: "最新版です",
    noExplanation: "説明はありません。",
    directDeps: "直接依存 {n} 件",
    caretClosed: "▸",
    caretOpen: "▾",
    ellipsis: "…",
    chainSep: "›",
  },
} as const satisfies Record<"en" | "ja", Record<string, string>>;

const STYLE = `
:root { color-scheme: light; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; font-size: 14px; color: #1d2330; background: #f6f6f3; }
body { margin: 0; }
header { padding: 12px 16px; background: #fff; border-bottom: 1px solid #ddd; }
h1 { font-size: 18px; margin: 0 0 2px; }
h2 { font-size: 16px; margin: 0 0 6px; word-break: break-all; }
h3 { font-size: 13px; margin: 14px 0 4px; color: #555; }
.meta, .dim { color: #666; font-size: 12px; margin: 0 0 8px; }
.controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.controls input { flex: 1 1 200px; min-width: 0; padding: 6px 8px; font: inherit; border: 1px solid #bbb; border-radius: 6px; }
.count { color: #444; }
.tabs { display: flex; gap: 4px; }
button, select { font: inherit; cursor: pointer; border: 1px solid #bbb; background: #fff; border-radius: 6px; padding: 4px 10px; color: inherit; }
button[aria-pressed="true"] { background: #1d2330; border-color: #1d2330; color: #fff; }
button:disabled { cursor: default; opacity: 0.5; }
button.link { border: none; background: none; padding: 0 2px; color: #1a55a8; text-align: left; word-break: break-all; }
button.caret { border: none; background: none; padding: 0; width: 18px; color: #666; }
span.caret { display: inline-block; width: 18px; }
.warnings { margin-top: 8px; padding: 6px 10px; background: #fff6e0; border: 1px solid #f0d58a; border-radius: 6px; }
.warnings ul { margin: 4px 0 0; padding-left: 18px; }
.note { margin: 8px 0 0; color: #8a5a00; }
main { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: 16px; padding: 16px; }
.view { min-width: 0; }
.detail { background: #fff; border: 1px solid #ddd; border-radius: 8px; padding: 12px; align-self: start; min-width: 0; }
@media (max-width: 800px) { main { grid-template-columns: minmax(0, 1fr); padding: 8px; } }
ul.tree, ul.list { list-style: none; margin: 0; padding: 0; }
ul.tree ul.tree { padding-left: 16px; margin-left: 8px; border-left: 1px dotted #c8c8c8; }
.row { display: flex; flex-wrap: wrap; gap: 6px; align-items: baseline; padding: 2px 4px; border-radius: 4px; }
ul.list > li { border-bottom: 1px solid #eee; padding: 4px; }
.name { font-weight: 600; }
.ver { color: #444; font-variant-numeric: tabular-nums; }
.badge { font-size: 11px; padding: 0 6px; border-radius: 9px; background: #eceef2; color: #444; }
.badge.kind-dev { background: #ece4fb; color: #5b3ea8; }
.badge.kind-optional { background: #fdf0d8; color: #8a5a00; }
.badge.platform { background: #fde4da; color: #a33a12; }
.badge.cycle { background: #f5d7d7; color: #8f1f1f; }
.more { font-size: 12px; color: #777; }
.selected { background: #fff1b8; }
.filter { display: flex; gap: 8px; align-items: center; margin-bottom: 8px; padding: 4px 8px; background: #e8f0fb; border-radius: 6px; }
.mindmap-bar { display: flex; gap: 8px; margin-bottom: 8px; }
.mindmap-wrap { overflow: auto; max-height: 80vh; background: #fff; border: 1px solid #ddd; border-radius: 8px; }
svg.mindmap { display: block; }
svg.mindmap .bubble { cursor: pointer; }
svg.mindmap .bubble:focus { outline: none; }
svg.mindmap .bubble:focus .ring, svg.mindmap .bubble.selected .ring { stroke-width: 6; }
svg.mindmap .label { font-size: 12px; fill: #333; paint-order: stroke; stroke: #fff; stroke-width: 4px; stroke-linejoin: round; }
svg.mindmap .hint { fill: #888; }
svg.mindmap .initial { font-weight: 600; }
.chain { margin: 4px 0; line-height: 1.6; word-break: break-all; }
.sep { color: #999; }
.expl { margin: 6px 0; padding: 6px 8px; background: #f6f6f3; border-radius: 6px; }
.expl-head { font-weight: 600; font-size: 12px; }
.expl-body { white-space: pre-wrap; word-break: break-word; }
`;

/**
 * Browser UI. Plain DOM + SVG built with createElement(NS)/textContent/setAttribute only.
 * Kept ASCII-only (symbols come from the labels) so the CSP hash cannot drift with encoding,
 * and free of backticks / "${" because it lives in a template literal. The mind-map layout is
 * spliced into the same IIFE, so the CSP hash covers exactly the emitted text.
 */
const SCRIPT =
  String.raw`
(() => {
  "use strict";
  const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const str = (v) => (typeof v === "string" ? v : "");
  const arr = (v) => (Array.isArray(v) ? v : []);
  const dataEl = document.getElementById("map-data");
  const payload = JSON.parse(dataEl ? dataEl.textContent : "{}");
  const model = isObj(payload) && isObj(payload.model) ? payload.model : {};
  const labels = new Map(isObj(payload) && isObj(payload.labels) ? Object.entries(payload.labels) : []);
  const t = (key, vars) => {
    let out = str(labels.get(key));
    if (vars) for (const [k, v] of Object.entries(vars)) out = out.split("{" + k + "}").join(String(v));
    return out;
  };

  const nodes = new Map();
  if (isObj(model.nodes)) {
    for (const [id, n] of Object.entries(model.nodes)) if (isObj(n)) nodes.set(id, n);
  }
  const ICON_RE = /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+\/]+={0,2}$/;
  const icons = new Map();
  if (isObj(model.icons)) {
    for (const [owner, uri] of Object.entries(model.icons)) {
      if (typeof uri === "string" && ICON_RE.test(uri)) icons.set(owner, uri);
    }
  }
  const roots = arr(model.roots).filter(isObj);
  const explanations = arr(model.explanations).filter(isObj);
  const warnings = arr(model.warnings).filter((w) => typeof w === "string");
  const offline = model.offline === true;

  const nameOf = (n) => str(n.name);
  const refsOf = (id) => {
    const n = nodes.get(id);
    return n ? arr(n.requiredBy).length : 0;
  };
  const nodeLabel = (id) => {
    const n = nodes.get(id);
    if (!n) return String(id);
    const v = str(n.version);
    return v ? nameOf(n) + "@" + v : nameOf(n);
  };
  const importerLabel = (imp) => (imp === "." ? t("rootImporter") : imp);
  const isImporterRef = (r) => typeof r === "string" && r.startsWith("importer:");
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

  const groups = new Map();
  for (const n of nodes.values()) {
    const name = nameOf(n);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(n);
  }
  for (const g of groups.values()) {
    g.sort((a, b) => cmp(str(a.version), str(b.version)) || cmp(str(a.id), str(b.id)));
  }
  const sortedNames = [...groups.keys()].sort(cmp);
  let multi = 0;
  for (const g of groups.values()) if (new Set(g.map((n) => str(n.version))).size > 1) multi++;

  const h = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const SVG_NS = "http://www.w3.org/2000/svg";
  const svgEl = (tag, attrs) => {
    const e = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
    return e;
  };
  const linkButton = (text, onClick) => {
    const b = h("button", "link", text);
    b.type = "button";
    b.addEventListener("click", onClick);
    return b;
  };

  const firstImporter = roots.some((r) => r.importer === ".")
    ? "."
    : roots.length > 0
      ? str(roots[0].importer)
      : null;
  const state = {
    view: "tree",
    query: "",
    filter: null,
    selected: null,
    center: firstImporter === null ? null : { type: "importer", importer: firstImporter },
    history: [],
    expanded: new Set(),
    rootPending: false,
  };
  const sameSel = (a, b) =>
    a.type === b.type && (a.type === "importer" ? a.importer === b.importer : a.id === b.id);

  let marks = { node: new Map(), importer: new Map() };
  const marksOf = (sel) =>
    (sel.type === "importer" ? marks.importer.get(sel.importer) : marks.node.get(sel.id)) || [];
  const mark = (sel, el) => {
    const m = sel.type === "importer" ? marks.importer : marks.node;
    const k = sel.type === "importer" ? sel.importer : sel.id;
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(el);
    if (state.selected && sameSel(state.selected, sel)) el.classList.add("selected");
  };

  // ---- layout ----
  const app = document.getElementById("app");
  const header = h("header");
  header.append(h("h1", "", t("title")));
  header.append(h("p", "meta", t("generatedAt", { t: str(model.generatedAt) })));
  const controls = h("div", "controls");
  const search = h("input");
  search.type = "search";
  search.placeholder = t("search");
  search.setAttribute("aria-label", t("search"));
  const tabs = h("div", "tabs");
  const tabButtons = new Map();
  for (const v of ["tree", "list", "mindmap"]) {
    const b = h("button", "", t("view_" + v));
    b.type = "button";
    b.addEventListener("click", () => {
      if (v === "mindmap" && state.view !== "mindmap" && state.rootPending && state.selected) {
        moveRoot(state.selected);
      }
      if (v === "mindmap") state.rootPending = false;
      state.view = v;
      render();
    });
    tabButtons.set(v, b);
    tabs.append(b);
  }
  controls.append(search, h("span", "count", t("count", { n: nodes.size, m: multi })), tabs);
  header.append(controls);
  if (warnings.length > 0) {
    const box = h("div", "warnings");
    box.append(h("strong", "", t("warnings")));
    const ul = h("ul");
    for (const w of warnings) ul.append(h("li", "", w));
    box.append(ul);
    header.append(box);
  }
  if (offline) header.append(h("p", "note", t("offline")));
  const main = h("main");
  const view = h("section", "view");
  const detail = h("aside", "detail");
  main.append(view, detail);
  app.append(header, main);

  search.addEventListener("input", () => {
    state.query = search.value;
    state.view = "list";
    render();
  });

  // A selection made outside the mind map (fromMap false) re-roots it the next time it is
  // opened; a later selection inside the map cancels that.
  function select(sel, fromMap) {
    state.rootPending = !fromMap;
    if (state.selected) for (const el of marksOf(state.selected)) el.classList.remove("selected");
    state.selected = sel;
    for (const el of marksOf(sel)) el.classList.add("selected");
    renderDetail();
  }

  // The mind map grows from state.center. Moving it pushes history so Back returns, and the
  // new root starts open one level deep (expansion is kept per path from the root).
  function moveRoot(c) {
    if (state.center && sameSel(state.center, c)) return;
    if (state.center) state.history.push(state.center);
    state.center = c;
    state.expanded = new Set();
  }

  function render() {
    marks = { node: new Map(), importer: new Map() };
    for (const [v, b] of tabButtons) b.setAttribute("aria-pressed", String(v === state.view));
    view.replaceChildren();
    if (state.view === "tree") renderTree();
    else if (state.view === "list") renderList();
    else renderMindmap();
  }

  function appendBadges(row, n, kind) {
    if (kind === "dev" || kind === "optional") {
      row.append(h("span", "badge kind-" + kind, t("kind_" + kind)));
    }
    if (!n) return;
    const source = str(n.source);
    if (source !== "npm") {
      const key = "source_" + source;
      row.append(h("span", "badge source", labels.has(key) ? t(key) : source));
    }
    if (n.platformSpecific === true) row.append(h("span", "badge platform", t("platform")));
  }

  // ---- tree ----
  function caretButton(li, build) {
    const b = h("button", "caret", t("caretClosed"));
    b.type = "button";
    b.setAttribute("aria-expanded", "false");
    let child = null;
    b.addEventListener("click", () => {
      if (child === null) {
        child = build();
        li.append(child);
      } else {
        child.hidden = !child.hidden;
      }
      b.setAttribute("aria-expanded", String(!child.hidden));
      b.textContent = t(child.hidden ? "caretClosed" : "caretOpen");
    });
    return b;
  }

  function nodeItem(id, kind, ancestors) {
    const li = h("li");
    const row = h("div", "row");
    li.append(row);
    const n = nodes.get(id);
    const cycle = ancestors.has(id);
    const children = n && !cycle ? arr(n.deps).filter((d) => typeof d === "string") : [];
    if (children.length > 0) {
      row.append(
        caretButton(li, () => {
          const next = new Set(ancestors);
          next.add(id);
          const sub = h("ul", "tree");
          for (const c of children) sub.append(nodeItem(c, null, next));
          return sub;
        }),
      );
    } else {
      row.append(h("span", "caret"));
    }
    const name = linkButton(n ? nameOf(n) : id, () => select({ type: "node", id }));
    name.classList.add("name");
    row.append(name);
    if (n && str(n.version)) row.append(h("span", "ver", str(n.version)));
    appendBadges(row, n, kind);
    if (cycle) row.append(h("span", "badge cycle", t("cycle")));
    const refs = n ? arr(n.requiredBy).length : 0;
    if (refs > 1) row.append(h("span", "more", t("otherPlaces", { n: refs - 1 })));
    mark({ type: "node", id }, row);
    return li;
  }

  function renderTree() {
    const ul = h("ul", "tree");
    for (const root of roots) {
      const imp = str(root.importer);
      const deps = arr(root.deps).filter((d) => isObj(d) && typeof d.id === "string");
      const li = h("li");
      const row = h("div", "row");
      const caret =
        deps.length > 0
          ? caretButton(li, () => {
              const sub = h("ul", "tree");
              for (const d of deps) sub.append(nodeItem(d.id, d.kind, new Set()));
              return sub;
            })
          : h("span", "caret");
      const label = linkButton(importerLabel(imp), () => select({ type: "importer", importer: imp }));
      label.classList.add("name");
      row.append(caret, label, h("span", "more", t("directDeps", { n: deps.length })));
      mark({ type: "importer", importer: imp }, row);
      li.append(row);
      ul.append(li);
      if (imp === firstImporter && deps.length > 0) caret.click();
    }
    view.append(ul);
  }

  // ---- list ----
  function renderList() {
    if (state.filter) {
      const chip = h("div", "filter");
      chip.append(h("span", "", t("filteredBy", { x: state.filter.label })));
      const clear = h("button", "", t("clearFilter"));
      clear.type = "button";
      clear.addEventListener("click", () => {
        state.filter = null;
        render();
      });
      chip.append(clear);
      view.append(chip);
    }
    const q = state.query.trim().toLowerCase();
    const ul = h("ul", "list");
    let shown = 0;
    for (const name of sortedNames) {
      if (q && !name.toLowerCase().includes(q)) continue;
      const group = groups.get(name);
      const members = state.filter ? group.filter((n) => state.filter.ids.has(n.id)) : group;
      if (members.length === 0) continue;
      shown++;
      const li = h("li", "row");
      li.append(h("span", "name", name));
      for (const n of members) {
        const id = str(n.id);
        const b = linkButton(str(n.version) || id, () => select({ type: "node", id }));
        b.classList.add("ver");
        mark({ type: "node", id }, b);
        li.append(b);
        appendBadges(li, n, null);
      }
      const distinct = new Set(group.map((m) => str(m.version))).size;
      if (distinct > 1) li.append(h("span", "badge", t("versions", { n: distinct })));
      ul.append(li);
    }
    view.append(shown > 0 ? ul : h("p", "dim", t("noMatches")));
  }

  // ---- mind map ----
` +
  MINDMAP_LAYOUT +
  // Plain template literal, not String.raw: this piece must contain no backslashes.
  `
  const COL = 220;
  const ROW = 44;
  const R = 16;
  const PAD = 24;
  const MAX_CHILDREN = 24;
  const kindColor = (k) => (k === "dev" ? "#7b5cd6" : k === "optional" ? "#d18f00" : "#3a6ea5");
  const round = (v) => Math.round(v * 10) / 10;
  const colorFor = (name) => {
    let x = 2166136261;
    for (const ch of name) {
      x ^= ch.codePointAt(0);
      x = Math.imul(x, 16777619);
    }
    return "hsl(" + ((x >>> 0) % 360) + ", 45%, 45%)";
  };
  const initialOf = (name) => {
    const slash = name.indexOf("/");
    const base = name.startsWith("@") && slash > 0 ? name.slice(slash + 1) : name;
    return (Array.from(base)[0] || "?").toUpperCase();
  };
  const shorten = (name) => {
    const cs = Array.from(name);
    return cs.length > 14 ? cs.slice(0, 13).join("") + t("ellipsis") : name;
  };
  const importerOfRef = (id) => id.slice("importer:".length);
  const labelOfId = (id) => (isImporterRef(id) ? importerLabel(importerOfRef(id)) : nodeLabel(id));

  // Direct dependencies with their kind; an importer root ("importer:" + name) maps to its deps.
  function childrenOf(id) {
    const out = [];
    const seen = new Set();
    const push = (cid, kind) => {
      if (typeof cid !== "string" || cid === id || seen.has(cid)) return;
      seen.add(cid);
      out.push({ id: cid, kind });
    };
    if (isImporterRef(id)) {
      const root = roots.find((r) => r.importer === importerOfRef(id));
      if (root) for (const d of arr(root.deps)) if (isObj(d)) push(d.id, d.kind);
    } else {
      const n = nodes.get(id);
      if (n) for (const d of arr(n.deps)) push(d, "prod");
    }
    return out;
  }

  function changeRoot(c) {
    moveRoot(c);
    select(c, true);
    render();
  }

  let mindmapWrap = null;

  function renderMindmap() {
    const bar = h("div", "mindmap-bar");
    const back = h("button", "", t("back"));
    back.type = "button";
    back.disabled = state.history.length === 0;
    back.addEventListener("click", () => {
      const prev = state.history.pop();
      if (!prev) return;
      state.center = prev;
      state.expanded = new Set();
      select(prev, true);
      render();
    });
    const picker = h("select");
    picker.setAttribute("aria-label", t("importer"));
    const none = h("option", "", t("importer"));
    none.value = "";
    none.disabled = true;
    picker.append(none);
    let picked = false;
    roots.forEach((r, i) => {
      const o = h("option", "", importerLabel(str(r.importer)));
      o.value = String(i);
      const c = state.center;
      if (c && c.type === "importer" && c.importer === r.importer) {
        o.selected = true;
        picked = true;
      }
      picker.append(o);
    });
    none.selected = !picked;
    picker.addEventListener("change", () => {
      const r = roots[Number(picker.value)];
      if (r) changeRoot({ type: "importer", importer: str(r.importer) });
    });
    bar.append(back, picker);
    view.append(bar);
    mindmapWrap = null;
    const center = state.center;
    if (!center) return;

    const rootId = center.type === "importer" ? "importer:" + center.importer : center.id;
    const lay = layoutMindmap(rootId, childrenOf, refsOf, state.expanded, MAX_CHILDREN);
    const width = 2 * PAD + (lay.maxDepth + 1) * COL;
    const height = 2 * PAD + Math.max(lay.rows, 1) * ROW;
    const svg = svgEl("svg", {
      width,
      height,
      viewBox: "0 0 " + width + " " + height,
      class: "mindmap",
    });
    const defs = svgEl("defs", {});
    const edges = svgEl("g", { fill: "none", stroke: "#c9ccd3", "stroke-width": 1.2 });
    const layer = svgEl("g", {});
    svg.append(defs, edges, layer);
    let clipSeq = 0;
    const xOf = (depth) => PAD + depth * COL + R;
    const yOf = (row) => round(PAD + row * ROW + R);
    const byPath = new Map(lay.items.map((it) => [it.path, it]));

    const edge = (parentPath, depth, row) => {
      const p = byPath.get(parentPath);
      if (!p) return;
      const x1 = xOf(p.depth) + R;
      const y1 = yOf(p.row);
      const x2 = xOf(depth) - R;
      const y2 = yOf(row);
      const mx = round((x1 + x2) / 2);
      const d = "M" + x1 + " " + y1 + " C" + mx + " " + y1 + " " + mx + " " + y2 + " " + x2 + " " + y2;
      edges.append(svgEl("path", { d }));
    };
    const onKey = (g, fn) => {
      g.addEventListener("click", fn);
      g.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          fn();
        }
      });
    };
    const titled = (g, text) => {
      const title = svgEl("title", {});
      title.textContent = text;
      g.append(title);
    };
    const labelAt = (g, x, y, text) => {
      const label = svgEl("text", {
        x: x + R + 6,
        y,
        "text-anchor": "start",
        "dominant-baseline": "central",
        class: "label",
      });
      label.textContent = text;
      g.append(label);
      return label;
    };
    const hint = (label, text) => {
      const s = svgEl("tspan", { class: "hint" });
      s.textContent = " " + text;
      label.append(s);
    };

    const bubbleAt = (path) => {
      if (!mindmapWrap) return null;
      for (const g of mindmapWrap.querySelectorAll(".bubble")) {
        if (g.getAttribute("data-path") === path) return g;
      }
      return null;
    };

    // Re-render after a fold change. The clicked item is re-centred among its children, so
    // scroll by how far it moved to keep it where it was on screen, and keep it focused.
    function activate(it) {
      if (it.state === "closed") {
        state.expanded.add(it.path);
      } else if (it.state === "open" && it.parentPath !== null) {
        state.expanded.delete(it.path);
        for (const k of [...state.expanded]) if (k.startsWith(it.path + ".")) state.expanded.delete(k);
      } else {
        select({ type: "node", id: it.id }, true);
        return;
      }
      const old = bubbleAt(it.path);
      const before = old ? old.getBoundingClientRect() : null;
      const left = mindmapWrap ? mindmapWrap.scrollLeft : 0;
      const top = mindmapWrap ? mindmapWrap.scrollTop : 0;
      select({ type: "node", id: it.id }, true);
      render();
      if (!mindmapWrap) return;
      mindmapWrap.scrollLeft = left;
      mindmapWrap.scrollTop = top;
      const g = bubbleAt(it.path);
      if (!g) return;
      if (before) {
        let now = g.getBoundingClientRect();
        mindmapWrap.scrollLeft += now.left - before.left;
        mindmapWrap.scrollTop += now.top - before.top;
        now = g.getBoundingClientRect();
        window.scrollBy(now.left - before.left, now.top - before.top);
      }
      g.scrollIntoView({ block: "nearest", inline: "nearest" });
      g.focus({ preventScroll: true });
    }

    function bubble(it, onActivate) {
      const id = it.id;
      const x = xOf(it.depth);
      const y = yOf(it.row);
      const kind = it.kind === "root" ? "prod" : it.kind;
      const n = nodes.get(id);
      const name = n ? nameOf(n) : String(id);
      const g = svgEl("g", { class: "bubble", tabindex: 0, role: "button", "data-path": it.path });
      const repeatNote = it.state === "repeat" ? " / " + t("repeatTitle") : "";
      g.setAttribute("aria-label", nodeLabel(id) + repeatNote);
      if (it.parentPath !== null && (it.state === "open" || it.state === "closed")) {
        g.setAttribute("aria-expanded", String(it.state === "open"));
      }
      const facts = [nodeLabel(id)];
      if (kind === "dev" || kind === "optional") facts.push(t("kind_" + kind));
      if (n && str(n.source) !== "npm") {
        const key = "source_" + str(n.source);
        facts.push(labels.has(key) ? t(key) : str(n.source));
      }
      if (n && n.platformSpecific === true) facts.push(t("platform"));
      if (it.state === "repeat") facts.push(t("repeatTitle"));
      titled(g, facts.join(" / "));
      const owner = n && typeof n.iconOwner === "string" ? n.iconOwner : null;
      const icon = owner === null ? undefined : icons.get(owner);
      if (icon !== undefined && ICON_RE.test(icon)) {
        const clipId = "clip" + clipSeq++;
        const clip = svgEl("clipPath", { id: clipId });
        clip.append(svgEl("circle", { cx: x, cy: y, r: R }));
        defs.append(clip);
        g.append(svgEl("circle", { cx: x, cy: y, r: R, fill: "#ffffff" }));
        const img = svgEl("image", {
          x: x - R,
          y: y - R,
          width: 2 * R,
          height: 2 * R,
          preserveAspectRatio: "xMidYMid slice",
          "clip-path": "url(#" + clipId + ")",
        });
        img.setAttribute("href", icon);
        g.append(img);
      } else {
        g.append(svgEl("circle", { cx: x, cy: y, r: R, fill: colorFor(name) }));
        const initial = svgEl("text", {
          x,
          y,
          "text-anchor": "middle",
          "dominant-baseline": "central",
          "font-size": Math.round(R * 0.9),
          fill: "#ffffff",
          class: "initial",
        });
        initial.textContent = initialOf(name);
        g.append(initial);
      }
      const ring = svgEl("circle", {
        cx: x,
        cy: y,
        r: R,
        fill: "none",
        stroke: kindColor(kind),
        "stroke-width": 3,
        class: "ring",
      });
      if (n && str(n.source) !== "npm") ring.setAttribute("stroke-dasharray", "5 3");
      g.append(ring);
      if (n && n.platformSpecific === true) {
        g.append(
          svgEl("circle", {
            cx: round(x + R * 0.72),
            cy: round(y - R * 0.72),
            r: Math.max(4, round(R * 0.28)),
            fill: "#e05d2c",
            stroke: "#ffffff",
            "stroke-width": 1.5,
          }),
        );
      }
      const label = labelAt(g, x, y, shorten(name));
      if (it.state === "closed") hint(label, t("caretClosed"));
      if (it.state === "repeat") hint(label, t("repeatMark"));
      onKey(g, onActivate);
      mark({ type: "node", id }, g);
      layer.append(g);
    }

    function importerBubble(it) {
      const x = xOf(it.depth);
      const y = yOf(it.row);
      const text = importerLabel(center.importer);
      const g = svgEl("g", { class: "bubble", tabindex: 0, role: "button", "data-path": it.path });
      g.setAttribute("aria-label", text);
      titled(g, text);
      g.append(svgEl("circle", { cx: x, cy: y, r: R, fill: "#1d2330", stroke: "#1d2330", class: "ring" }));
      labelAt(g, x, y, shorten(text));
      onKey(g, () => select(center, true));
      mark(center, g);
      layer.append(g);
    }

    function moreBubble(m) {
      const x = xOf(m.depth);
      const y = yOf(m.row);
      const text = t("moreDeps", { n: m.count });
      const g = svgEl("g", { class: "bubble", tabindex: 0, role: "button" });
      titled(g, text);
      g.append(
        svgEl("circle", {
          cx: x,
          cy: y,
          r: R,
          fill: "#e4e6ea",
          stroke: "#9aa0aa",
          "stroke-width": 2,
          class: "ring",
        }),
      );
      const txt = svgEl("text", {
        x,
        y,
        "text-anchor": "middle",
        "dominant-baseline": "central",
        "font-size": Math.round(R * 0.6),
        fill: "#333333",
      });
      txt.textContent = "+" + m.count;
      g.append(txt);
      labelAt(g, x, y, text);
      onKey(g, () => {
        state.filter = {
          label: t("depsOf", { x: labelOfId(m.parentId) }),
          ids: new Set(childrenOf(m.parentId).map((c) => c.id)),
        };
        state.query = "";
        search.value = "";
        state.view = "list";
        render();
      });
      layer.append(g);
    }

    for (const it of lay.items) if (it.parentPath !== null) edge(it.parentPath, it.depth, it.row);
    for (const m of lay.more) edge(m.parentPath, m.depth, m.row);
    for (const it of lay.items) {
      if (it.parentPath === null) {
        if (center.type === "importer") importerBubble(it);
        else bubble(it, () => select(center, true));
      } else {
        bubble(it, () => activate(it));
      }
    }
    for (const m of lay.more) moreBubble(m);
    const wrap = h("div", "mindmap-wrap");
    wrap.append(svg);
    view.append(wrap);
    mindmapWrap = wrap;
  }

  // ---- detail ----
  const MAX_CHAINS = 20;
  const CHAIN_BUDGET = 50000;
  function chainsFor(id) {
    const chains = [];
    let total = 0;
    let budget = CHAIN_BUDGET;
    let truncated = false;
    const path = [id];
    const onPath = new Set([id]);
    const emit = (c) => {
      total++;
      if (chains.length < MAX_CHAINS) chains.push(c);
    };
    const walk = (cur) => {
      if (budget-- <= 0) {
        truncated = true;
        return;
      }
      const n = nodes.get(cur);
      const parents = n ? arr(n.requiredBy).filter((p) => typeof p === "string") : [];
      if (parents.length === 0) emit(path.slice());
      for (const p of parents) {
        if (isImporterRef(p)) {
          emit(path.concat([p]));
          continue;
        }
        if (onPath.has(p)) continue;
        path.push(p);
        onPath.add(p);
        walk(p);
        path.pop();
        onPath.delete(p);
        if (truncated) return;
      }
    };
    walk(id);
    return { chains, total, truncated };
  }

  function explanationText(e) {
    if (e.status === "can-raise") return t("canRaise", { x: str(e.maxVersion) });
    if (e.status === "latest") return t("latest");
    return str(e.text) || t("noExplanation");
  }

  function renderDetail() {
    detail.replaceChildren();
    const sel = state.selected;
    if (!sel) {
      detail.append(h("p", "dim", t("selectHint")));
      return;
    }
    if (sel.type === "importer") {
      detail.append(h("h2", "", importerLabel(sel.importer)));
      const root = roots.find((r) => r.importer === sel.importer);
      detail.append(h("p", "dim", t("directDeps", { n: root ? arr(root.deps).length : 0 })));
      return;
    }
    const n = nodes.get(sel.id);
    detail.append(h("h2", "", n ? nameOf(n) : String(sel.id)));
    const meta = h("div", "row");
    if (n && str(n.version)) meta.append(h("span", "ver", str(n.version)));
    appendBadges(meta, n, null);
    detail.append(meta);

    detail.append(h("h3", "", t("requiredBy")));
    const res = chainsFor(sel.id);
    if (res.chains.length === 0) detail.append(h("p", "dim", t("noChains")));
    for (const chain of res.chains) {
      const p = h("div", "chain");
      chain
        .slice()
        .reverse()
        .forEach((step, i) => {
          if (i > 0) p.append(h("span", "sep", " " + t("chainSep") + " "));
          if (isImporterRef(step)) {
            const imp = step.slice("importer:".length);
            p.append(linkButton(importerLabel(imp), () => select({ type: "importer", importer: imp })));
          } else if (step === sel.id) {
            p.append(h("strong", "", nodeLabel(step)));
          } else {
            p.append(linkButton(nodeLabel(step), () => select({ type: "node", id: step })));
          }
        });
      detail.append(p);
    }
    const rest = res.total - res.chains.length;
    if (rest > 0 || res.truncated) {
      detail.append(h("p", "dim", t(res.truncated ? "moreChainsAtLeast" : "moreChains", { n: rest })));
    }

    if (n && arr(n.requiredBy).some(isImporterRef)) {
      detail.append(h("h3", "", t("explanation")));
      // Match by importer + the dependency's node id, so aliased deps (key name differs) are found.
      const found = [];
      for (const r of roots) {
        for (const d of arr(r.deps)) {
          if (!isObj(d) || d.id !== n.id) continue;
          const e = explanations.find((x) => x.importer === r.importer && x.name === d.name);
          if (e) found.push(e);
        }
      }
      if (found.length === 0) detail.append(h("p", "dim", t(offline ? "offline" : "noExplanation")));
      for (const e of found) {
        const box = h("div", "expl");
        box.append(h("div", "expl-head", importerLabel(str(e.importer))));
        box.append(h("div", "expl-body", explanationText(e)));
        if (e.status === "can-raise") box.append(h("div", "dim", t("premise")));
        detail.append(box);
      }
    }
  }

  render();
  renderDetail();
})();
`;

const sha256 = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;

/** Make JSON safe inside a <script> element: no tag, comment or entity starts, no JS line breaks. */
function escapeForScript(json: string): string {
  return json.replace(
    /[<>&\u2028\u2029]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

/** Render the dependency map as one self-contained HTML page (no network on open). */
export function renderHtml(model: MapModel, locale: "en" | "ja"): string {
  const lang = locale === "ja" ? "ja" : "en";
  const labels = LABELS[lang];
  const icons = Object.fromEntries(
    Object.entries(model.icons).filter(([, uri]) => ICON_DATA_URI.test(uri)),
  );
  const data = escapeForScript(JSON.stringify({ model: { ...model, icons }, labels }));
  const csp = `default-src 'none'; img-src data:; script-src ${sha256(SCRIPT)}; style-src ${sha256(STYLE)}`;
  return [
    "<!DOCTYPE html>",
    `<html lang="${lang}">`,
    "<head>",
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${csp}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${labels.title}</title>`,
    `<style>${STYLE}</style>`,
    "</head>",
    "<body>",
    '<div id="app"></div>',
    `<script type="application/json" id="map-data">${data}</script>`,
    `<script>${SCRIPT}</script>`,
    "</body>",
    "</html>",
    "",
  ].join("\n");
}
