import {
  countContained,
  type DependencyProvider,
  highestContained,
  type Unavailable,
} from "pubgrub-ts";
import { compare, parse, parseRange, type SemVer, type SemverSet } from "pubgrub-ts-semver";

/** The subset of an npm packument this resolver needs. */
export interface Packument {
  versions: Record<string, { dependencies?: Record<string, string> }>;
}

/**
 * Retrieves a package's packument. Resolves to `null` only when the registry says the package
 * does not exist (404); throws {@link RegistryUnreachableError} when the registry could not
 * answer (any other non-2xx status, a network error, a timeout).
 */
export type Fetcher = (pkg: string) => Promise<Packument | null>;

/** The registry could not be asked about `pkg`; says nothing about whether `pkg` exists. */
export class RegistryUnreachableError extends Error {
  constructor(
    readonly pkg: string,
    readonly detail: string,
  ) {
    super(`could not reach registry.npmjs.org (${pkg}): ${detail}`);
    this.name = "RegistryUnreachableError";
  }
}

/**
 * The {@link RegistryUnreachableError} behind `e`, following `cause` (the solver wraps provider
 * failures in a `ProviderError`); null when there is none.
 */
export function unreachableCause(e: unknown): RegistryUnreachableError | null {
  let cur = e;
  for (let depth = 0; depth < 10 && cur instanceof Error; depth++) {
    if (cur instanceof RegistryUnreachableError) return cur;
    cur = cur.cause;
  }
  return null;
}

interface Entry {
  version: SemVer;
  deps: ReadonlyMap<string, SemverSet>;
}

/**
 * A {@link DependencyProvider} backed by npm-style packuments fetched via an
 * injected {@link Fetcher} (so tests stay offline). Packuments are cached.
 */
export class RegistryProvider implements DependencyProvider<SemVer, SemverSet> {
  private readonly cache = new Map<string, Entry[] | null>();
  /** Names the registry could not be reached for: asked once, then the error is rethrown. */
  private readonly unreachable = new Map<string, RegistryUnreachableError>();

  constructor(private readonly fetcher: Fetcher) {}

  async chooseVersion(pkg: string, set: SemverSet): Promise<SemVer | null> {
    const entries = await this.load(pkg);
    return entries ? highestContained(entries, set, compare) : null;
  }

  async dependencies(
    pkg: string,
    version: SemVer,
  ): Promise<ReadonlyMap<string, SemverSet> | Unavailable> {
    const entries = await this.load(pkg);
    const entry = entries?.find((e) => compare(e.version, version) === 0);
    return entry ? entry.deps : { unavailable: pkg };
  }

  async prioritize(pkg: string, set: SemverSet): Promise<number> {
    const entries = await this.load(pkg);
    return entries ? -countContained(entries, set) : 0;
  }

  private async load(pkg: string): Promise<Entry[] | null> {
    const cached = this.cache.get(pkg);
    if (cached !== undefined) return cached;
    const failed = this.unreachable.get(pkg);
    if (failed !== undefined) throw failed;
    let packument: Packument | null;
    try {
      packument = await this.fetcher(pkg);
    } catch (e) {
      const down = unreachableCause(e);
      if (down !== null) this.unreachable.set(pkg, down);
      throw e;
    }
    const entries = packument ? parsePackument(packument) : null;
    this.cache.set(pkg, entries);
    return entries;
  }
}

function parsePackument(packument: Packument): Entry[] {
  const entries: Entry[] = [];
  for (const [versionString, meta] of Object.entries(packument.versions)) {
    let version: SemVer;
    try {
      version = parse(versionString);
    } catch {
      continue; // skip versions we can't parse
    }
    const deps = new Map<string, SemverSet>();
    for (const [name, range] of Object.entries(meta.dependencies ?? {})) {
      try {
        deps.set(name, parseRange(range));
      } catch {
        // Skip specs that are not semver ranges (npm: aliases, git/github:, file:, URLs,
        // dist-tags): an edge keyed on the dependency name would point the solver at the
        // wrong package. Unlike a workspace package's own (commands.ts reports those as
        // skipped), these are third-party internals and are dropped silently, as documented.
      }
    }
    entries.push({ version, deps });
  }
  return entries;
}
