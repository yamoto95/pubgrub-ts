import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { parseYamlLite, YamlLiteError } from "../../src/map/yaml-lite.js";

// packages/workspace/test/map/ -> repo root is four levels up.
const repoRoot = fileURLToPath(new URL("../../../..", import.meta.url));

describe("parseYamlLite", () => {
  test("block maps, quoted keys, flow maps and sequences", () => {
    const doc = parseYamlLite(
      "lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    devDependencies:\n      '@types/node':\n        specifier: ^25.9.3\n        version: 25.9.3\n  packages/core: {}\n\npackages:\n\n  '@esbuild/darwin-arm64@0.27.7':\n    resolution: {integrity: sha512-abc==}\n    cpu: [arm64]\n    os: [darwin]\n",
    );
    expect(doc.lockfileVersion).toBe("9.0");
    expect(doc).toMatchObject({
      importers: {
        ".": {
          devDependencies: { "@types/node": { specifier: "^25.9.3", version: "25.9.3" } },
        },
        "packages/core": {},
      },
      packages: {
        "@esbuild/darwin-arm64@0.27.7": {
          resolution: { integrity: "sha512-abc==" },
          cpu: ["arm64"],
          os: ["darwin"],
        },
      },
    });
  });

  test("single-quote escape, booleans, block sequence", () => {
    expect(parseYamlLite("a: 'it''s'\nb: true\nc:\n  - x\n  - 'y'\n")).toEqual({
      a: "it's",
      b: true,
      c: ["x", "y"],
    });
  });

  test("values containing colons and parens stay strings", () => {
    const doc = parseYamlLite(
      "v: 4.1.8(vite@8.0.16(esbuild@0.27.7))\nr: {tarball: https://example.com/a.tgz}\n",
    );
    expect(doc).toEqual({
      v: "4.1.8(vite@8.0.16(esbuild@0.27.7))",
      r: { tarball: "https://example.com/a.tgz" },
    });
  });

  test("null, double quotes, numbers stay strings, comments, valueless key", () => {
    const doc = parseYamlLite(
      '# head\na: null\nb: "x\\"y\\\\z"\nc: 9.0\n  # indented comment\nd:\ne: false\nf:\n  g: 1\n',
    );
    expect(doc).toEqual({ a: null, b: 'x"y\\z', c: "9.0", d: null, e: false, f: { g: "1" } });
  });

  test("a comment after a quoted scalar is allowed; text without a space before # is not", () => {
    expect(parseYamlLite(`packages:\n  - "packages/*" # all packages\na: 'x'   # note\n`)).toEqual({
      packages: ["packages/*"],
      a: "x",
    });
    expect(() => parseYamlLite('a: "x"# no space\n')).toThrow("trailing text after string");
    expect(() => parseYamlLite('a: "x" y\n')).toThrow("trailing text after string");
  });

  test("sequence at the same indent as its key", () => {
    expect(parseYamlLite("a:\n- x\n- y\nb: z\n")).toEqual({ a: ["x", "y"], b: "z" });
  });

  test("unsupported syntax throws YamlLiteError with the line", () => {
    expect(() => parseYamlLite("a: &x b\n")).toThrow(YamlLiteError);
    expect(() => parseYamlLite("a: [[x]]\n")).toThrow(YamlLiteError);
    expect(() => parseYamlLite("a: {b: {c: d}}\n")).toThrow(YamlLiteError);
    expect(() => parseYamlLite('a: "\\q"\n')).toThrow(YamlLiteError);
    expect(() => parseYamlLite('a: "\\x4"\n')).toThrow(YamlLiteError);
    expect(() => parseYamlLite("a: {b: |}\n")).toThrow(YamlLiteError);
    expect(() => parseYamlLite("a: 1\n---\nb: 2\n")).toThrow(YamlLiteError);
    try {
      parseYamlLite("ok: 1\nb: &x\n  t\n");
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(YamlLiteError);
      expect((e as YamlLiteError).line).toBe(2);
    }
  });

  test("double-quoted escapes", () => {
    const doc = parseYamlLite(
      'a: "tab\\there\\nline\\r\\0\\/\\\\\\""\nb: "\\x41\\u00e9\\U0001F600\\e\\ \\_\\N\\L\\P\\a\\b\\f\\v"\n',
    );
    expect(doc).toEqual({
      a: 'tab\there\nline\r\0/\\"',
      b: "A\u00e9\u{1F600}\u001b \u00a0\u0085\u2028\u2029\u0007\b\f\v",
    });
  });

  test("literal block scalars with chomping and an indentation indicator", () => {
    const doc = parseYamlLite(
      "clip: |\n  one\n\n  # not a comment\n    indented\n\nstrip: |-\n  x\n  y\n\n\nkeep: |+\n  x\n\n\nind: |2\n    two-extra\n  base\nempty: |\nafter: z\n",
    );
    expect(doc).toEqual({
      clip: "one\n\n# not a comment\n  indented\n",
      strip: "x\ny",
      keep: "x\n\n\n",
      ind: "  two-extra\nbase\n",
      empty: "",
      after: "z",
    });
  });

  test("folded block scalars", () => {
    const doc = parseYamlLite("f: >\n  a\n  b\n\n  c\n    more\n  d\ng: >-\n  x\n  y\n");
    expect(doc).toEqual({ f: "a b\nc\n  more\nd\n", g: "x y" });
  });

  test("block scalar nested in a map, followed by sibling keys", () => {
    const doc = parseYamlLite(
      "packages:\n  old@1.0.0:\n    deprecated: |-\n      line one\n      line two\n    engines: {node: '>=8'}\n  next@1.0.0:\n    resolution: {integrity: x}\n",
    );
    expect(doc).toEqual({
      packages: {
        "old@1.0.0": { deprecated: "line one\nline two", engines: { node: ">=8" } },
        "next@1.0.0": { resolution: { integrity: "x" } },
      },
    });
  });

  test("a leading --- document marker is skipped", () => {
    expect(parseYamlLite("# c\n---\na: b\n")).toEqual({ a: "b" });
  });

  test("reads this repository's own pnpm-lock.yaml", () => {
    const doc = parseYamlLite(readFileSync(`${repoRoot}pnpm-lock.yaml`, "utf8"));
    expect(doc.importers).toHaveProperty(".");
  });
});
