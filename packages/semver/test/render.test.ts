import fc from "fast-check";
import { describe, expect, test } from "vitest";
import { parseRange } from "../src/range.js";
import { SemverSet } from "../src/set.js";

const render = (range: string) => parseRange(range).toString();

describe("SemverSet canonical rendering", () => {
  test("empty and full", () => {
    expect(SemverSet.empty().toString()).toBe("<none>");
    expect(parseRange("*").toString()).toBe("any");
  });

  test("caret / tilde notation", () => {
    expect(render("^1.2.3")).toBe("^1.2.3");
    expect(render("^0.2.3")).toBe("^0.2.3");
    expect(render("^0.0.3")).toBe("^0.0.3");
    expect(render("^2.0.0")).toBe("^2.0.0");
    expect(render("~1.2.3")).toBe("~1.2.3");
  });

  test("exact and unbounded", () => {
    expect(render("1.2.3")).toBe("1.2.3");
    expect(render(">=1.1.0")).toBe(">=1.1.0");
    expect(render("<1.1.0")).toBe("<1.1.0");
  });

  test("general bounded interval", () => {
    expect(render(">=1.2.0 <1.5.0")).toBe(">=1.2.0 <1.5.0");
  });

  test("union joins with ||", () => {
    expect(render(">=1.0.0 <2.0.0 || >=3.0.0")).toBe("^1.0.0 || >=3.0.0");
  });
});

const num = fc.integer({ min: 0, max: 6 });
const core = fc.tuple(num, num, num).map(([a, b, c]) => `${a}.${b}.${c}`);
const op = fc.constantFrom("", "^", "~", ">=", "<=", ">", "<", "=");
const preTag = fc.constantFrom("", "", "", "-alpha", "-rc.1");
const comp = fc.tuple(op, core, preTag).map(([o, c, p]) => `${o}${c}${p}`);
const group = fc.array(comp, { minLength: 1, maxLength: 2 }).map((cs) => cs.join(" "));
const rangeStr = fc.array(group, { minLength: 1, maxLength: 2 }).map((gs) => gs.join(" || "));

describe("render round-trips through parse", () => {
  test("parse(render(s)).equals(s) for parse-derived sets", () => {
    fc.assert(
      fc.property(rangeStr, (r) => {
        const s = parseRange(r);
        if (s.isEmpty) return true; // "<none>" is a display form, not a parseable range
        return parseRange(s.toString()).equals(s);
      }),
      { numRuns: 2000 },
    );
  });
});
