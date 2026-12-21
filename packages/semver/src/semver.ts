/** A parsed Semantic Versioning 2.0.0 version. */
export interface SemVer {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  /** Dot-separated prerelease identifiers; numeric ones are stored as numbers. */
  readonly prerelease: readonly (string | number)[];
  /** Dot-separated build-metadata identifiers (ignored in precedence). */
  readonly build: readonly string[];
}

const RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

export function parse(input: string): SemVer {
  const m = RE.exec(input.trim());
  if (m === null) throw new Error(`Invalid semantic version: "${input}"`);
  const pre = m[4];
  const build = m[5];
  const [major, minor, patch] = [Number(m[1]), Number(m[2]), Number(m[3])];
  // Beyond 2^53 - 1 a number no longer holds the digits exactly; node-semver rejects these too.
  if (![major, minor, patch].every(Number.isSafeInteger)) {
    throw new Error(`Invalid semantic version: "${input}" (component too large)`);
  }
  return {
    major,
    minor,
    patch,
    prerelease: pre ? pre.split(".").map((id) => (/^\d+$/.test(id) ? Number(id) : id)) : [],
    build: build ? build.split(".") : [],
  };
}

export function format(v: SemVer): string {
  let s = `${v.major}.${v.minor}.${v.patch}`;
  if (v.prerelease.length > 0) s += `-${v.prerelease.join(".")}`;
  if (v.build.length > 0) s += `+${v.build.join(".")}`;
  return s;
}

export function compare(a: SemVer, b: SemVer): number {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  return comparePrerelease(a.prerelease, b.prerelease);
}

/** Whether two versions have equal precedence (build metadata ignored). */
export function equals(a: SemVer, b: SemVer): boolean {
  return compare(a, b) === 0;
}

function comparePrerelease(
  a: readonly (string | number)[],
  b: readonly (string | number)[],
): number {
  // A version with a prerelease has lower precedence than one without (1.0.0-x < 1.0.0).
  if (a.length === 0 && b.length === 0) return 0;
  if (a.length === 0) return 1;
  if (b.length === 0) return -1;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const ai = a[i];
    const bi = b[i];
    if (ai === undefined || bi === undefined) break;
    const c = compareIdentifier(ai, bi);
    if (c !== 0) return c;
  }
  return a.length - b.length; // a longer set of identifiers has higher precedence
}

function compareIdentifier(a: string | number, b: string | number): number {
  const aNum = typeof a === "number";
  const bNum = typeof b === "number";
  if (aNum && bNum) return a - b;
  if (aNum) return -1; // numeric identifiers are lower than alphanumeric
  if (bNum) return 1;
  return a < b ? -1 : a > b ? 1 : 0; // ASCII lexicographic
}
