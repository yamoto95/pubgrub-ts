import type { VersionSet } from "./version-set.js";

export type Compare<V> = (a: V, b: V) => number;

export interface Bound<V> {
  readonly value: V;
  readonly inclusive: boolean;
}

/** `start = null` means -∞, `end = null` means +∞. */
export interface Interval<V> {
  readonly start: Bound<V> | null;
  readonly end: Bound<V> | null;
}

/**
 * A version set represented as a normalized, ordered union of disjoint intervals
 * over a totally-ordered value type `V` (ordering supplied by `cmp`).
 *
 * Operations on two `Ranges` assume they share the same `cmp`.
 */
export class Ranges<V> implements VersionSet<V, Ranges<V>> {
  private constructor(
    readonly cmp: Compare<V>,
    readonly intervals: readonly Interval<V>[],
  ) {}

  static empty<V>(cmp: Compare<V>): Ranges<V> {
    return new Ranges(cmp, []);
  }

  static full<V>(cmp: Compare<V>): Ranges<V> {
    return new Ranges(cmp, [{ start: null, end: null }]);
  }

  static singleton<V>(cmp: Compare<V>, v: NoInfer<V>): Ranges<V> {
    return new Ranges(cmp, [
      { start: { value: v, inclusive: true }, end: { value: v, inclusive: true } },
    ]);
  }

  /** Half-open interval `[lo, hi)`. Normalizes to empty when `lo >= hi`. */
  static between<V>(cmp: Compare<V>, lo: NoInfer<V>, hi: NoInfer<V>): Ranges<V> {
    if (cmp(lo, hi) >= 0) return new Ranges(cmp, []);
    return new Ranges(cmp, [
      { start: { value: lo, inclusive: true }, end: { value: hi, inclusive: false } },
    ]);
  }

  /** A single interval from explicit bounds (`null` = unbounded). Normalizes degenerate to empty. */
  static interval<V>(
    cmp: Compare<V>,
    start: Bound<NoInfer<V>> | null,
    end: Bound<NoInfer<V>> | null,
  ): Ranges<V> {
    if (start && end) {
      const c = cmp(start.value, end.value);
      if (c > 0 || (c === 0 && !(start.inclusive && end.inclusive))) return new Ranges(cmp, []);
    }
    return new Ranges(cmp, [{ start, end }]);
  }

  get isEmpty(): boolean {
    return this.intervals.length === 0;
  }

  contains(v: V): boolean {
    return this.intervals.some((iv) => this.inInterval(iv, v));
  }

  private inInterval(iv: Interval<V>, v: V): boolean {
    if (iv.start) {
      const c = this.cmp(v, iv.start.value);
      if (c < 0 || (c === 0 && !iv.start.inclusive)) return false;
    }
    if (iv.end) {
      const c = this.cmp(v, iv.end.value);
      if (c > 0 || (c === 0 && !iv.end.inclusive)) return false;
    }
    return true;
  }

  equals(other: Ranges<V>): boolean {
    if (this.intervals.length !== other.intervals.length) return false;
    for (let k = 0; k < this.intervals.length; k++) {
      const a = this.intervals[k];
      const b = other.intervals[k];
      if (!a || !b) return false;
      if (!this.boundEq(a.start, b.start) || !this.boundEq(a.end, b.end)) return false;
    }
    return true;
  }

  intersect(other: Ranges<V>): Ranges<V> {
    const out: Interval<V>[] = [];
    const A = this.intervals;
    const B = other.intervals;
    let i = 0;
    let j = 0;
    while (i < A.length && j < B.length) {
      const a = A[i];
      const b = B[j];
      if (!a || !b) break;
      const start = this.maxLower(a.start, b.start);
      const end = this.minUpper(a.end, b.end);
      if (this.nonEmptyInterval(start, end)) out.push({ start, end });
      // Advance the interval that ends first; it cannot overlap anything later.
      if (this.compareUpper(a.end, b.end) <= 0) i++;
      else j++;
    }
    return new Ranges(this.cmp, out);
  }

  complement(): Ranges<V> {
    const out: Interval<V>[] = [];
    let lo: Bound<V> | null = null; // start of the current gap (-∞ initially)
    for (const iv of this.intervals) {
      if (iv.start !== null) {
        const hi: Bound<V> = { value: iv.start.value, inclusive: !iv.start.inclusive };
        if (this.nonEmptyInterval(lo, hi)) out.push({ start: lo, end: hi });
      }
      if (iv.end === null) return new Ranges(this.cmp, out); // this interval covers +∞
      lo = { value: iv.end.value, inclusive: !iv.end.inclusive };
    }
    out.push({ start: lo, end: null });
    return new Ranges(this.cmp, out);
  }

  union(other: Ranges<V>): Ranges<V> {
    // De Morgan: a ∪ b = ¬(¬a ∩ ¬b). Keeps the result normalized for free.
    return this.complement().intersect(other.complement()).complement();
  }

  difference(other: Ranges<V>): Ranges<V> {
    return this.intersect(other.complement());
  }

  /** Mint a singleton from this set's comparator (VersionSet contract). */
  singleton(v: V): Ranges<V> {
    return Ranges.singleton(this.cmp, v);
  }

  /** Mint the full set from this set's comparator (VersionSet contract). */
  full(): Ranges<V> {
    return Ranges.full(this.cmp);
  }

  toString(): string {
    if (this.isEmpty) return "∅";
    return this.intervals
      .map((iv) => {
        if (!iv.start && !iv.end) return "*";
        const parts: string[] = [];
        if (iv.start) parts.push(`${iv.start.inclusive ? ">=" : ">"}${String(iv.start.value)}`);
        if (iv.end) parts.push(`${iv.end.inclusive ? "<=" : "<"}${String(iv.end.value)}`);
        return parts.join(" ");
      })
      .join(" || ");
  }

  /** Whether this set is contained in `other` (the "satisfies" check). */
  subsetOf(other: Ranges<V>): boolean {
    return this.intersect(other).equals(this);
  }

  /** Whether this set shares at least one version with `other` (not disjoint). */
  intersects(other: Ranges<V>): boolean {
    return !this.intersect(other).isEmpty;
  }

  private boundEq(a: Bound<V> | null, b: Bound<V> | null): boolean {
    if (a === null || b === null) return a === b;
    return this.cmp(a.value, b.value) === 0 && a.inclusive === b.inclusive;
  }

  /** Compare two lower bounds (null = -∞). Smaller result = wider on the low side. */
  private compareLower(a: Bound<V> | null, b: Bound<V> | null): number {
    if (a === null && b === null) return 0;
    if (a === null) return -1;
    if (b === null) return 1;
    const c = this.cmp(a.value, b.value);
    if (c !== 0) return c;
    if (a.inclusive === b.inclusive) return 0;
    return a.inclusive ? -1 : 1; // inclusive lower bound is smaller (wider)
  }

  /** Compare two upper bounds (null = +∞). Larger result = wider on the high side. */
  private compareUpper(a: Bound<V> | null, b: Bound<V> | null): number {
    if (a === null && b === null) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    const c = this.cmp(a.value, b.value);
    if (c !== 0) return c;
    if (a.inclusive === b.inclusive) return 0;
    return a.inclusive ? 1 : -1; // inclusive upper bound is larger (wider)
  }

  private maxLower(a: Bound<V> | null, b: Bound<V> | null): Bound<V> | null {
    return this.compareLower(a, b) >= 0 ? a : b;
  }

  private minUpper(a: Bound<V> | null, b: Bound<V> | null): Bound<V> | null {
    return this.compareUpper(a, b) <= 0 ? a : b;
  }

  /** Whether the interval [start, end] (with the given inclusivity) is non-empty. */
  private nonEmptyInterval(start: Bound<V> | null, end: Bound<V> | null): boolean {
    if (start === null || end === null) return true;
    const c = this.cmp(start.value, end.value);
    if (c < 0) return true;
    if (c === 0) return start.inclusive && end.inclusive;
    return false;
  }
}
