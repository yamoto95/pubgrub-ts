import { type Interval, Ranges } from "pubgrub-ts";
import { compare, format, type SemVer } from "./semver.js";
import type { SemverSet } from "./set.js";

const CMP = compare;
const ver = (major: number, minor: number, patch: number): SemVer => ({
  major,
  minor,
  patch,
  prerelease: [],
  build: [],
});

/**
 * Canonical rendering of a SemverSet back into an npm range string, used by
 * error reporting. The release component drives the notation; the prerelease
 * component (when present) is appended as explicit bounds. `parse(render(s))`
 * reproduces `s` for any parse-derived set.
 */
export function renderSemverSet(s: SemverSet): string {
  if (s.isEmpty) return "<none>";
  if (s.releases.equals(Ranges.full(CMP)) && s.prereleases.isEmpty) return "any";
  const parts: string[] = [];
  for (const iv of s.releases.intervals) parts.push(renderRelease(iv));
  for (const iv of s.prereleases.intervals) parts.push(renderBounds(iv));
  return parts.join(" || ");
}

function renderRelease(iv: Interval<SemVer>): string {
  const { start, end } = iv;
  if (start && end && start.inclusive && !end.inclusive) {
    if (compare(end.value, caretUpper(start.value)) === 0) return `^${format(start.value)}`;
    if (compare(end.value, tildeUpper(start.value)) === 0) return `~${format(start.value)}`;
  }
  return renderBounds(iv);
}

function renderBounds(iv: Interval<SemVer>): string {
  const { start, end } = iv;
  if (start === null && end === null) return "*";
  if (start && end && start.inclusive && end.inclusive && compare(start.value, end.value) === 0) {
    return format(start.value);
  }
  const parts: string[] = [];
  if (start) parts.push(`${start.inclusive ? ">=" : ">"}${format(start.value)}`);
  if (end) parts.push(`${end.inclusive ? "<=" : "<"}${format(end.value)}`);
  return parts.join(" ");
}

function caretUpper(x: SemVer): SemVer {
  if (x.major > 0) return ver(x.major + 1, 0, 0);
  if (x.minor > 0) return ver(0, x.minor + 1, 0);
  return ver(0, 0, x.patch + 1);
}

function tildeUpper(x: SemVer): SemVer {
  return ver(x.major, x.minor + 1, 0);
}
