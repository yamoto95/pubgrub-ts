import { Ranges } from "pubgrub-ts";
import { compare, type SemVer } from "./semver.js";
import { SemverSet } from "./set.js";

const CMP = compare;

type Op = ">=" | ">" | "<" | "<=" | "=";

interface Comparator {
  op: Op;
  version: SemVer;
}

/** A possibly-partial version (missing parts and x/X/* become `undefined`). */
interface Partial {
  major: number | undefined;
  minor: number | undefined;
  patch: number | undefined;
  prerelease: (string | number)[];
}

export interface ParseRangeOptions {
  /** Admit prereleases in every tuple, not only those a comparator names. */
  includePrerelease?: boolean;
}

/** Parse an npm range string into a {@link SemverSet}. */
export function parseRange(input: string, opts: ParseRangeOptions = {}): SemverSet {
  const includePre = opts.includePrerelease ?? false;
  const groups = input.trim().split("||");
  let result = SemverSet.empty();
  for (const g of groups) {
    result = result.union(parseComparatorSet(g.trim(), includePre));
  }
  return result;
}

function parseComparatorSet(group: string, includePre: boolean): SemverSet {
  if (group === "" || group === "*" || group === "any") {
    return SemverSet.of(Ranges.full(CMP), includePre ? Ranges.full(CMP) : Ranges.empty(CMP));
  }
  const comparators = expandGroup(group);
  let releases = Ranges.full(CMP);
  let preNum = Ranges.full(CMP);
  let mask = Ranges.empty(CMP);
  let anyMask = false;
  for (const c of comparators) {
    releases = releases.intersect(releaseRange(c));
    preNum = preNum.intersect(prereleaseRange(c));
    if (c.version.prerelease.length > 0) {
      mask = mask.union(tuplePrereleaseRange(c.version));
      anyMask = true;
    }
  }
  // A prerelease is admitted only inside a tuple that some comparator named with
  // a prerelease (the npm AND-group rule) — unless includePrerelease widens it.
  const prereleases = includePre ? preNum : anyMask ? preNum.intersect(mask) : Ranges.empty(CMP);
  return SemverSet.of(releases, prereleases);
}

function expandGroup(raw: string): Comparator[] {
  // node-semver allows whitespace between an operator and its version (">= 1.5.0"); join them
  // first so the whitespace split below sees one comparator, not an operator and a version.
  // As in node-semver, "~"/"^" always join; a comparison operator joins only a version.
  const group = raw.replace(/(~>?|\^)\s+/g, "$1").replace(/(>=|<=|>|<|=)\s+(?=[v\d*xX])/g, "$1");
  const hyphen = group.split(/\s+-\s+/);
  if (hyphen.length === 2) return expandHyphen(hyphen[0] ?? "", hyphen[1] ?? "");
  return group
    .split(/\s+/)
    .filter((t) => t.length > 0)
    .flatMap(expandToken);
}

function expandToken(token: string): Comparator[] {
  const m = /^(>=|<=|>|<|=|\^|~>?)?\s*(.*)$/.exec(token);
  if (m === null) throw new Error(`Invalid comparator: "${token}"`);
  if (m[1] !== undefined && m[2] === "") throw new Error(`Invalid comparator: "${token}"`);
  const p = parsePartial(m[2] ?? "");
  switch (m[1] ?? "") {
    case "^":
      return caret(p);
    case "~":
    case "~>": // node-semver reads "~>" as "~"
      return tilde(p);
    case ">":
      return gt(p);
    case ">=":
      return gte(p);
    case "<":
      return lt(p);
    case "<=":
      return lte(p);
    default:
      return xRange(p); // "" or "="
  }
}

function parsePartial(raw: string): Partial {
  // A leading "v" is allowed and build metadata is ignored, as in node-semver.
  const s = raw
    .trim()
    .replace(/^v(?=[\dxX*])/, "")
    .replace(/\+.*$/, "");
  if (s === "" || s === "*" || s === "x" || s === "X") {
    return { major: undefined, minor: undefined, patch: undefined, prerelease: [] };
  }
  let core = s;
  let prerelease: (string | number)[] = [];
  const dash = s.indexOf("-");
  if (dash >= 0) {
    core = s.slice(0, dash);
    prerelease = s
      .slice(dash + 1)
      .split(".")
      .map((id) => (/^\d+$/.test(id) ? Number(id) : id));
  }
  const parts = core.split(".");
  const conv = (part: string | undefined): number | undefined => {
    if (part === undefined || part === "" || part === "x" || part === "X" || part === "*") {
      return undefined;
    }
    const n = Number(part);
    if (!Number.isSafeInteger(n) || n < 0) throw new Error(`Invalid version: "${raw}"`);
    return n;
  };
  return { major: conv(parts[0]), minor: conv(parts[1]), patch: conv(parts[2]), prerelease };
}

function v(
  major: number,
  minor: number,
  patch: number,
  prerelease: (string | number)[] = [],
): SemVer {
  return { major, minor, patch, prerelease, build: [] };
}

function tupleOf(w: SemVer): SemVer {
  return { major: w.major, minor: w.minor, patch: w.patch, prerelease: [], build: [] };
}

const gteV = (version: SemVer): Comparator => ({ op: ">=", version });
const ltV = (version: SemVer): Comparator => ({ op: "<", version });

function xRange(p: Partial): Comparator[] {
  if (p.major === undefined) return [];
  if (p.minor === undefined) return [gteV(v(p.major, 0, 0)), ltV(v(p.major + 1, 0, 0))];
  if (p.patch === undefined) return [gteV(v(p.major, p.minor, 0)), ltV(v(p.major, p.minor + 1, 0))];
  return [{ op: "=", version: v(p.major, p.minor, p.patch, p.prerelease) }];
}

function caret(p: Partial): Comparator[] {
  if (p.major === undefined) return [];
  const major = p.major;
  const minor = p.minor ?? 0;
  const patch = p.patch ?? 0;
  const lo = v(major, minor, patch, p.patch !== undefined ? p.prerelease : []);
  let hi: SemVer;
  if (major > 0) hi = v(major + 1, 0, 0);
  else if (minor > 0) hi = v(0, minor + 1, 0);
  else if (p.minor === undefined) hi = v(1, 0, 0);
  else if (p.patch === undefined) hi = v(0, 1, 0);
  else hi = v(0, 0, patch + 1);
  return [gteV(lo), ltV(hi)];
}

function tilde(p: Partial): Comparator[] {
  if (p.major === undefined) return [];
  const major = p.major;
  const minor = p.minor ?? 0;
  const patch = p.patch ?? 0;
  const lo = v(major, minor, patch, p.patch !== undefined ? p.prerelease : []);
  const hi = p.minor === undefined ? v(major + 1, 0, 0) : v(major, minor + 1, 0);
  return [gteV(lo), ltV(hi)];
}

function gte(p: Partial): Comparator[] {
  if (p.major === undefined) return [];
  return [gteV(v(p.major, p.minor ?? 0, p.patch ?? 0, p.patch !== undefined ? p.prerelease : []))];
}

function lte(p: Partial): Comparator[] {
  if (p.major === undefined) return [];
  if (p.minor === undefined) return [ltV(v(p.major + 1, 0, 0))];
  if (p.patch === undefined) return [ltV(v(p.major, p.minor + 1, 0))];
  return [{ op: "<=", version: v(p.major, p.minor, p.patch, p.prerelease) }];
}

function gt(p: Partial): Comparator[] {
  if (p.major === undefined) return [{ op: "<", version: v(0, 0, 0) }]; // >* matches nothing
  if (p.minor === undefined) return [gteV(v(p.major + 1, 0, 0))];
  if (p.patch === undefined) return [gteV(v(p.major, p.minor + 1, 0))];
  return [{ op: ">", version: v(p.major, p.minor, p.patch, p.prerelease) }];
}

function lt(p: Partial): Comparator[] {
  if (p.major === undefined) return [{ op: "<", version: v(0, 0, 0) }]; // <* matches nothing
  return [ltV(v(p.major, p.minor ?? 0, p.patch ?? 0, p.patch !== undefined ? p.prerelease : []))];
}

function expandHyphen(aRaw: string, bRaw: string): Comparator[] {
  const a = parsePartial(aRaw);
  const b = parsePartial(bRaw);
  const lower = gteV(
    v(a.major ?? 0, a.minor ?? 0, a.patch ?? 0, a.patch !== undefined ? a.prerelease : []),
  );
  if (b.major === undefined) return [lower];
  let upper: Comparator;
  if (b.minor === undefined) upper = ltV(v(b.major + 1, 0, 0));
  else if (b.patch === undefined) upper = ltV(v(b.major, b.minor + 1, 0));
  else upper = { op: "<=", version: v(b.major, b.minor, b.patch, b.prerelease) };
  return [lower, upper];
}

/** Interval over the release universe; prerelease-tagged bounds snap to the numeric tuple. */
function releaseRange(c: Comparator): Ranges<SemVer> {
  const hasPre = c.version.prerelease.length > 0;
  const t = tupleOf(c.version);
  if (c.op === "=") return hasPre ? Ranges.empty(CMP) : Ranges.singleton(CMP, t);
  if (c.op === ">=") return Ranges.interval(CMP, { value: t, inclusive: true }, null);
  if (c.op === ">") return Ranges.interval(CMP, { value: t, inclusive: hasPre }, null);
  if (c.op === "<") return Ranges.interval(CMP, null, { value: t, inclusive: false });
  return Ranges.interval(CMP, null, { value: t, inclusive: !hasPre }); // "<="
}

/** Interval over the prerelease universe; bounds keep their exact prerelease tags. */
function prereleaseRange(c: Comparator): Ranges<SemVer> {
  const w = c.version;
  if (c.op === "=") return Ranges.singleton(CMP, w);
  if (c.op === ">=") return Ranges.interval(CMP, { value: w, inclusive: true }, null);
  if (c.op === ">") return Ranges.interval(CMP, { value: w, inclusive: false }, null);
  if (c.op === "<") return Ranges.interval(CMP, null, { value: w, inclusive: false });
  return Ranges.interval(CMP, null, { value: w, inclusive: true }); // "<="
}

/** All prereleases sharing the comparator's [major, minor, patch] tuple: [M.m.p-0, M.m.p). */
function tuplePrereleaseRange(w: SemVer): Ranges<SemVer> {
  const lo = v(w.major, w.minor, w.patch, [0]);
  const hi = tupleOf(w);
  return Ranges.interval(CMP, { value: lo, inclusive: true }, { value: hi, inclusive: false });
}
