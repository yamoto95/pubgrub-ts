import type { Compare } from "./ranges.js";
import type { VersionSet } from "./version-set.js";

/** The highest version among `entries` that `set` contains, or null if none. */
export function highestContained<V, S extends VersionSet<V, S>>(
  entries: Iterable<{ version: V }>,
  set: S,
  cmp: Compare<V>,
): V | null {
  let best: V | null = null;
  for (const e of entries) {
    if (set.contains(e.version) && (best === null || cmp(e.version, best) > 0)) {
      best = e.version;
    }
  }
  return best;
}

/** How many of `entries` have a version that `set` contains. */
export function countContained<V, S extends VersionSet<V, S>>(
  entries: Iterable<{ version: V }>,
  set: S,
): number {
  let count = 0;
  for (const e of entries) {
    if (set.contains(e.version)) count++;
  }
  return count;
}
