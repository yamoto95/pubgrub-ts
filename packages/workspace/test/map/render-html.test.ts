import { createHash } from "node:crypto";
import { describe, expect, test } from "vitest";
import type { MapModel, MapNode } from "../../src/map/model.js";
import { renderHtml } from "../../src/map/render-html.js";

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

function node(name: string, version: string, extra: Partial<MapNode> = {}): MapNode {
  return {
    id: `${name}@${version}`,
    name,
    version,
    source: "npm",
    platformSpecific: false,
    deps: [],
    requiredBy: [],
    ...extra,
  };
}

const sampleModel: MapModel = {
  generatedAt: "2026-12-14T00:00:00.000Z",
  roots: [
    {
      importer: ".",
      deps: [{ id: "a@1.0.0", name: "a", kind: "prod", specifier: "^1.0.0" }],
    },
  ],
  nodes: {
    "a@1.0.0": node("a", "1.0.0", {
      deps: ["b@2.0.0"],
      requiredBy: ["importer:."],
      iconOwner: "acme",
    }),
    "b@2.0.0": node("b", "2.0.0", { requiredBy: ["a@1.0.0"] }),
  },
  explanations: [{ importer: ".", name: "a", current: "1.0.0", status: "latest" }],
  offline: false,
  icons: { acme: PNG },
  warnings: [],
};

function modelWithNodeNamed(name: string): MapModel {
  const id = `${name}@1.0.0`;
  return {
    ...sampleModel,
    roots: [{ importer: name, deps: [{ id, name, kind: "dev", specifier: name }] }],
    nodes: { [id]: node(name, "1.0.0", { requiredBy: [`importer:${name}`], iconOwner: name }) },
    explanations: [{ importer: name, name, current: "1.0.0", status: "pinned", text: name }],
    warnings: [name],
  };
}

const uiScript = (html: string) => /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? "";
const dataJson = (html: string) =>
  /<script type="application\/json" id="map-data">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? "";

const evil = "</script><img src=x onerror=alert(1)>";

describe("renderHtml", () => {
  test("untrusted strings cannot break out of the data script", () => {
    const html = renderHtml(modelWithNodeNamed(evil), "en");
    expect(html).not.toContain("</script><img");
    expect(html).not.toMatch(/<img/i);
  });

  test("the data script contains no raw <, >, &, U+2028 or U+2029", () => {
    const name = "<!--a&b>\u2028\u2029";
    const json = dataJson(renderHtml(modelWithNodeNamed(name), "en"));
    for (const ch of ["<", ">", "&", "\u2028", "\u2029"]) expect(json).not.toContain(ch);
    expect(JSON.parse(json).model.warnings).toEqual([name]);
  });

  test("CSP hashes match the inline script and style", () => {
    const html = renderHtml(sampleModel, "en");
    const script = uiScript(html);
    const style = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";
    const h = (s: string) => `'sha256-${createHash("sha256").update(s).digest("base64")}'`;
    expect(script.length).toBeGreaterThan(0);
    expect(style.length).toBeGreaterThan(0);
    expect(html).toContain(
      `default-src 'none'; img-src data:; script-src ${h(script)}; style-src ${h(style)}`,
    );
  });

  test("the CSP meta comes before any script or style", () => {
    const html = renderHtml(sampleModel, "en");
    const csp = html.indexOf('http-equiv="Content-Security-Policy"');
    expect(csp).toBeGreaterThan(-1);
    expect(csp).toBeLessThan(html.indexOf("<script"));
    expect(csp).toBeLessThan(html.indexOf("<style"));
  });

  test("no remote resources and no HTML-string DOM APIs", () => {
    const html = renderHtml(sampleModel, "en");
    expect(html).not.toMatch(/\b(src|href)\s*=\s*["']?https?:/i);
    expect(html).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  });

  test("the UI script parses and cannot terminate its own element", () => {
    const script = uiScript(renderHtml(sampleModel, "en"));
    expect(() => new Function(script)).not.toThrow();
    expect(script).not.toMatch(/<\/script|<!--|<script/i);
    // ASCII-only so the CSP hash does not depend on how the page is decoded.
    expect([...script].every((c) => c.charCodeAt(0) < 128)).toBe(true);
  });

  test("icons other than data URIs are never emitted", () => {
    const html = renderHtml({ ...sampleModel, icons: { x: "https://evil.example/a.png" } }, "en");
    expect(html).not.toContain("https://evil.example");
  });

  test("only base64 png / jpeg / gif / webp data URIs are kept", () => {
    const icons = {
      png: PNG,
      jpeg: "data:image/jpeg;base64,/9j/4AAQ",
      gif: "data:image/gif;base64,R0lGODlh",
      webp: "data:image/webp;base64,UklGRg==",
      svg: "data:image/svg+xml;base64,PHN2Zz4=",
      plain: "data:image/png,abc",
      junk: 'data:image/png;base64,AAAA" onload="x',
    };
    const json = dataJson(renderHtml({ ...sampleModel, icons }, "en"));
    expect(Object.keys(JSON.parse(json).model.icons)).toEqual(["png", "jpeg", "gif", "webp"]);
  });

  test("embedded data round-trips", () => {
    const html = renderHtml(sampleModel, "ja");
    const json = dataJson(html);
    expect(JSON.parse(json).model).toEqual(sampleModel);
    expect(html).toContain('lang="ja"');
  });

  test("labels follow the locale", () => {
    const en = JSON.parse(dataJson(renderHtml(sampleModel, "en")));
    const ja = JSON.parse(dataJson(renderHtml(sampleModel, "ja")));
    expect(renderHtml(sampleModel, "en")).toContain('lang="en"');
    expect(en.labels.offline).toBe("No solver explanations (--offline)");
    expect(ja.labels.offline).toBe("ソルバ説明なし（--offline）");
    expect(Object.keys(ja.labels).sort()).toEqual(Object.keys(en.labels).sort());
  });

  test("labels carry the solver premise shown with can-raise results", () => {
    const en = JSON.parse(dataJson(renderHtml(sampleModel, "en")));
    const ja = JSON.parse(dataJson(renderHtml(sampleModel, "ja")));
    expect(en.labels.premise).toBe(
      "Reasoning assumes one version per package and ignores peer dependencies.",
    );
    expect(ja.labels.premise).toBe(
      "1パッケージ1バージョン・peer 依存を考慮しない前提での推論です。",
    );
  });

  test("mind map replaces orbit", () => {
    for (const [locale, label] of [
      ["en", "Mind map"],
      ["ja", "マインドマップ"],
    ] as const) {
      const html = renderHtml(sampleModel, locale);
      expect(JSON.parse(dataJson(html)).labels.view_mindmap).toBe(label);
      expect(html).not.toMatch(/orbit/i);
      expect(uiScript(html)).not.toMatch(/orbit/i);
    }
  });

  test("layout is embedded", () => {
    expect(uiScript(renderHtml(sampleModel, "en"))).toContain("function layoutMindmap(");
  });

  test("the plain template-literal part of the UI script has no backslash", () => {
    // From the mind-map splice on, the source is a plain template literal, where a
    // backslash would be read as an escape instead of emitted as-is.
    const script = uiScript(renderHtml(sampleModel, "en"));
    const splice = script.indexOf("// ---- mind map ----");
    expect(splice).toBeGreaterThan(-1);
    expect(script.slice(splice).includes("\\")).toBe(false);
  });

  test("output is deterministic", () => {
    expect(renderHtml(sampleModel, "en")).toBe(renderHtml(structuredClone(sampleModel), "en"));
  });
});
