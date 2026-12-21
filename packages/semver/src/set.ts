import { type Compare, Ranges, type VersionSet } from "pubgrub-ts";
import { renderSemverSet } from "./render.js";
import { compare, type SemVer } from "./semver.js";

const CMP: Compare<SemVer> = compare;

/**
 * An npm-faithful version set, represented as the product of two independent
 * universes: `releases` (versions without a prerelease tag) and `prereleases`
 * (versions with one). Boolean operations delegate component-wise, which keeps
 * the algebra sound while honoring npm's prerelease opt-in rule (a prerelease is
 * only admitted by a comparator that explicitly mentions one).
 */
export class SemverSet implements VersionSet<SemVer, SemverSet> {
  private constructor(
    readonly releases: Ranges<SemVer>,
    readonly prereleases: Ranges<SemVer>,
  ) {}

  static of(releases: Ranges<SemVer>, prereleases: Ranges<SemVer>): SemverSet {
    return new SemverSet(releases, prereleases);
  }

  static empty(): SemverSet {
    return new SemverSet(Ranges.empty(CMP), Ranges.empty(CMP));
  }

  static full(): SemverSet {
    return new SemverSet(Ranges.full(CMP), Ranges.full(CMP));
  }

  static singleton(v: SemVer): SemverSet {
    const point = Ranges.singleton(CMP, v);
    const none = Ranges.empty(CMP);
    return v.prerelease.length > 0 ? new SemverSet(none, point) : new SemverSet(point, none);
  }

  get isEmpty(): boolean {
    return this.releases.isEmpty && this.prereleases.isEmpty;
  }

  contains(v: SemVer): boolean {
    return v.prerelease.length > 0 ? this.prereleases.contains(v) : this.releases.contains(v);
  }

  intersect(other: SemverSet): SemverSet {
    return new SemverSet(
      this.releases.intersect(other.releases),
      this.prereleases.intersect(other.prereleases),
    );
  }

  union(other: SemverSet): SemverSet {
    return new SemverSet(
      this.releases.union(other.releases),
      this.prereleases.union(other.prereleases),
    );
  }

  complement(): SemverSet {
    return new SemverSet(this.releases.complement(), this.prereleases.complement());
  }

  difference(other: SemverSet): SemverSet {
    return new SemverSet(
      this.releases.difference(other.releases),
      this.prereleases.difference(other.prereleases),
    );
  }

  subsetOf(other: SemverSet): boolean {
    return this.releases.subsetOf(other.releases) && this.prereleases.subsetOf(other.prereleases);
  }

  intersects(other: SemverSet): boolean {
    return (
      this.releases.intersects(other.releases) || this.prereleases.intersects(other.prereleases)
    );
  }

  equals(other: SemverSet): boolean {
    return this.releases.equals(other.releases) && this.prereleases.equals(other.prereleases);
  }

  singleton(v: SemVer): SemverSet {
    return SemverSet.singleton(v);
  }

  full(): SemverSet {
    return SemverSet.full();
  }

  toString(): string {
    return renderSemverSet(this);
  }
}
