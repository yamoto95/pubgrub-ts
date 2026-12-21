import fc from "fast-check";
import semver from "semver";
import { describe, test } from "vitest";
import { parseRange } from "../src/range.js";
import { parse } from "../src/semver.js";

const num = fc.integer({ min: 0, max: 6 });
const core = fc.tuple(num, num, num).map(([a, b, c]) => `${a}.${b}.${c}`);
const op = fc.constantFrom("", "^", "~", "~>", ">=", "<=", ">", "<", "=");
// Spellings node-semver also accepts: a space after the operator, a leading `v`, build metadata.
const gap = fc.constantFrom("", "", " ");
const vee = fc.constantFrom("", "", "v");
const build = fc.constantFrom("", "", "+build", "+b.1");
const comp = fc
  .tuple(op, gap, vee, core, build)
  .map(([o, g, w, c, b]) => (o === "" ? `${w}${c}${b}` : `${o}${g}${w}${c}${b}`));
const group = fc.array(comp, { minLength: 1, maxLength: 2 }).map((cs) => cs.join(" "));
const rangeStr = fc.array(group, { minLength: 1, maxLength: 2 }).map((gs) => gs.join(" || "));

describe("node-semver oracle", () => {
  test("release versions agree with node-semver", () => {
    fc.assert(
      fc.property(
        rangeStr,
        core,
        (r, vstr) => parseRange(r).contains(parse(vstr)) === semver.satisfies(vstr, r),
      ),
      { numRuns: 3000 },
    );
  });

  test("prerelease versions agree with node-semver", () => {
    const preTag = fc.constantFrom("-alpha", "-beta.1", "-rc.0", "-0", "-alpha.2");
    const preVer = fc.tuple(num, num, num, preTag).map(([a, b, c, p]) => `${a}.${b}.${c}${p}`);
    const preComp = fc
      .tuple(op, gap, vee, core, fc.constantFrom("", "", "-alpha", "-beta.1", "-rc.0"), build)
      .map(([o, g, w, c, p, b]) => (o === "" ? `${w}${c}${p}${b}` : `${o}${g}${w}${c}${p}${b}`));
    const preGroup = fc.array(preComp, { minLength: 1, maxLength: 2 }).map((cs) => cs.join(" "));
    const preRange = fc
      .array(preGroup, { minLength: 1, maxLength: 2 })
      .map((gs) => gs.join(" || "));
    fc.assert(
      fc.property(
        preRange,
        preVer,
        (r, vstr) => parseRange(r).contains(parse(vstr)) === semver.satisfies(vstr, r),
      ),
      { numRuns: 3000 },
    );
  });
});
