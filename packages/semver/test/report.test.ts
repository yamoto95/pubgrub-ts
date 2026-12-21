import { formatDerivation, solve } from "pubgrub-ts";
import { describe, expect, test } from "vitest";
import { makeProvider, rootDeps } from "./helpers.js";

const linearWorld = () =>
  makeProvider({
    foo: { "1.0.0": { bar: "^2.0.0" } },
    bar: { "2.0.0": { baz: "^3.0.0" } },
    baz: { "1.0.0": {}, "3.0.0": {} },
  });

const EN_LINEAR = [
  "Because no version of foo satisfies >1.0.0 <2.0.0 and foo 1.0.0 depends on bar ^2.0.0, foo ^1.0.0 requires bar ^2.0.0.",
  "Because bar 2.0.0 depends on baz ^3.0.0 and no version of bar satisfies >2.0.0 <3.0.0, bar ^2.0.0 requires baz ^3.0.0.",
  "Because foo ^1.0.0 requires bar ^2.0.0 and bar ^2.0.0 requires baz ^3.0.0, foo ^1.0.0 requires baz ^3.0.0.",
  "Because foo ^1.0.0 requires baz ^3.0.0 and the root project depends on baz ^1.0.0, foo ^1.0.0 is forbidden.",
  "Because foo ^1.0.0 is forbidden and the root project depends on foo ^1.0.0, version solving failed.",
].join("\n");

const JA_LINEAR = [
  "foo に >1.0.0 <2.0.0 を満たすバージョンが存在しない、かつ foo 1.0.0 が bar ^2.0.0 に依存する ため、foo ^1.0.0 は bar ^2.0.0 を必要とする。",
  "bar 2.0.0 が baz ^3.0.0 に依存する、かつ bar に >2.0.0 <3.0.0 を満たすバージョンが存在しない ため、bar ^2.0.0 は baz ^3.0.0 を必要とする。",
  "foo ^1.0.0 は bar ^2.0.0 を必要とする、かつ bar ^2.0.0 は baz ^3.0.0 を必要とする ため、foo ^1.0.0 は baz ^3.0.0 を必要とする。",
  "foo ^1.0.0 は baz ^3.0.0 を必要とする、かつ ルートが baz ^1.0.0 に依存する ため、foo ^1.0.0 は選択できない。",
  "foo ^1.0.0 は選択できない、かつ ルートが foo ^1.0.0 に依存する ため、バージョン解決に失敗しました。",
].join("\n");

describe("error reporting", () => {
  test("linear failure — English golden", async () => {
    const result = await solve({
      rootDeps: rootDeps({ foo: "^1.0.0", baz: "^1.0.0" }),
      provider: linearWorld(),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.explanation).toBe(EN_LINEAR);
  });

  test("linear failure — Japanese golden", async () => {
    const result = await solve({
      rootDeps: rootDeps({ foo: "^1.0.0", baz: "^1.0.0" }),
      provider: linearWorld(),
      locale: "ja",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.explanation).toBe(JA_LINEAR);
  });

  test("template overrides are applied", async () => {
    const result = await solve({
      rootDeps: rootDeps({ foo: "^1.0.0", baz: "^1.0.0" }),
      provider: linearWorld(),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const custom = formatDerivation(result.rootCause, { templates: { failed: "NO SOLUTION" } });
      expect(custom).toContain("NO SOLUTION");
      expect(custom).not.toContain("version solving failed");
    }
  });

  test("branching failure explains both foo branches", async () => {
    const provider = makeProvider({
      foo: { "1.0.0": { a: "^1.0.0", b: "^1.0.0" }, "1.1.0": { x: "^1.0.0", y: "^1.0.0" } },
      a: { "1.0.0": { b: "^2.0.0" } },
      b: { "1.0.0": {}, "2.0.0": {} },
      x: { "1.0.0": { y: "^2.0.0" } },
      y: { "1.0.0": {}, "2.0.0": {} },
    });
    const result = await solve({ rootDeps: rootDeps({ foo: "^1.0.0" }), provider });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.explanation).toContain("version solving failed");
      expect(result.explanation).toContain("foo 1.0.0 is forbidden");
      expect(result.explanation).toContain("foo 1.1.0 requires y ^2.0.0");
    }
  });
});
