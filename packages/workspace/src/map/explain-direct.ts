import { type SolveResult, solve } from "pubgrub-ts";
import { compare, format, parse, parseRange, type SemVer, type SemverSet } from "pubgrub-ts-semver";
import { privateFilter } from "../private-filter.js";
import { type Fetcher, RegistryProvider, unreachableCause } from "../registry-provider.js";
import type { DirectExplanation, MapNode, MapRoot, RootDep } from "./model.js";
import type { RegistryConfig } from "./npmrc.js";

export interface ExplainProgress {
  importer: string;
  /** 1-based. */
  index: number;
  total: number;
}

export interface ExplainDirectInput {
  roots: MapRoot[];
  nodes: Record<string, MapNode>;
  fetcher: Fetcher;
  /** Decides which names may be sent to the fetcher (transitive ones included). */
  registryConfig: RegistryConfig;
  locale: "en" | "ja";
  /** Called before each importer is explained. */
  onProgress?: (progress: ExplainProgress) => void;
}

const T = {
  en: {
    preface: "Reasoning assumes one version per package and ignores peer dependencies.",
    notInLock: "Not found in the lockfile.",
    source: (source: string) => `The source is "${source}", not the public npm registry.`,
    notSemver: "The declared specifier or the locked version is not a plain semver form.",
    noData: "The registry returned no data for this package.",
    noVersion: "The solver returned no version.",
    lookupFailed: (msg: string) => `The registry lookup failed: ${msg}`,
    unreachable: (pkg: string, detail: string) =>
      `The registry could not be reached for ${pkg}: ${detail}`,
    higherCopy: (name: string, version: string) =>
      `The lockfile already holds ${name}@${version}, which contradicts the solver result.`,
    severalCopies:
      "This importer needs several copies of some package: its declared dependencies cannot be " +
      "satisfied with one version per package, which is all the solver can model. So whether " +
      "this dependency could go higher cannot be answered here.",
    notChecked: (names: string) =>
      `A dependency that is not on registry.npmjs.org could not be checked: ${names}. ` +
      "So whether this dependency could go higher cannot be answered here.",
    baselineContext: "Why the declared dependencies fail with one version per package:",
  },
  ja: {
    preface: "1パッケージ1バージョン・peer 依存を考慮しない前提での推論です。",
    notInLock: "lockfile に見つかりません。",
    source: (source: string) => `取得元が "${source}" で、npm 公開レジストリではありません。`,
    notSemver: "宣言レンジかロック済みバージョンが単純な semver 形式ではありません。",
    noData: "レジストリからこのパッケージのデータが返りませんでした。",
    noVersion: "ソルバがバージョンを返しませんでした。",
    lookupFailed: (msg: string) => `レジストリへの問い合わせに失敗しました: ${msg}`,
    unreachable: (pkg: string, detail: string) =>
      `${pkg} についてレジストリに接続できませんでした: ${detail}`,
    higherCopy: (name: string, version: string) =>
      `lockfile には既に ${name}@${version} があり、ソルバの結果と矛盾します。`,
    severalCopies:
      "この importer はどれかのパッケージを複数コピー必要としています。宣言どおりの依存を" +
      "1パッケージ1バージョンでは満たせず、ソルバはその状態を表せません。そのため、" +
      "この依存をもっと上げられるかはここでは判断できません。",
    notChecked: (names: string) =>
      `registry.npmjs.org にない依存を確認できませんでした: ${names}。` +
      "そのため、この依存をもっと上げられるかはここでは判断できません。",
    baselineContext: "宣言どおりの依存が1パッケージ1バージョンで解けない理由:",
  },
} as const;

interface Candidate {
  dep: RootDep;
  cur: SemVer;
  range: SemverSet;
}

type SemverSolve = SolveResult<SemVer, SemverSet>;

function tryParseRange(spec: string): SemverSet | null {
  try {
    return parseRange(spec);
  } catch {
    return null;
  }
}

function tryParse(version: string): SemVer | null {
  try {
    return parse(version);
  } catch {
    return null;
  }
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * For each direct dependency, ask the solver whether it could go above the
 * locked version when its declared range is replaced by `>current`.
 */
export async function explainDirectDeps(input: ExplainDirectInput): Promise<DirectExplanation[]> {
  const { roots, nodes, fetcher, registryConfig, locale, onProgress } = input;
  const t = T[locale];
  // Names `privateFilter` holds back are dropped as edges and cannot sink a solve; names held
  // back for their lockfile source read as "no data" and can, so only those are reported.
  const noData = new Set<string>();
  const filter = privateFilter(
    npmSourceFetcher(fetcher, nodes, noData),
    registryConfig,
    () => false,
  );
  // The cache is shared across importers, so pick the names this failure actually mentions.
  const withheld = (explanation: string): string[] =>
    [...noData].filter((name) => mentions(explanation, name)).sort();
  const provider = new RegistryProvider(filter.fetcher);
  const out: DirectExplanation[] = [];

  for (const [i, root] of roots.entries()) {
    onProgress?.({ importer: root.importer, index: i + 1, total: roots.length });

    // Solvable direct deps of this importer (npm source, parseable specifier and version).
    const candidates = new Map<RootDep, Candidate>();
    for (const dep of root.deps) {
      const node = Object.hasOwn(nodes, dep.id) ? nodes[dep.id] : undefined;
      if (node?.source !== "npm") continue;
      const range = tryParseRange(dep.catalogSpecifier ?? dep.specifier);
      const cur = tryParse(node.version);
      if (range && cur) candidates.set(dep, { dep, cur, range });
    }

    // The importer's declared set, solved once and only when some dep needs it.
    let baseline: Promise<SemverSolve> | undefined;
    const solveBaseline = (): Promise<SemverSolve> => {
      baseline ??= (async () => {
        const rootDeps = new Map<string, SemverSet>();
        for (const c of candidates.values()) {
          if (await isFetchable(provider, c.dep.name)) rootDeps.set(c.dep.name, c.range);
        }
        return solve({ rootDeps, provider, locale });
      })();
      return baseline;
    };

    for (const dep of root.deps) {
      const node = Object.hasOwn(nodes, dep.id) ? nodes[dep.id] : undefined;
      const base = { importer: root.importer, name: dep.name, current: node?.version ?? "" };
      const cand = candidates.get(dep);
      if (!node || !cand) {
        const reason = !node
          ? t.notInLock
          : node.source !== "npm"
            ? t.source(node.source)
            : t.notSemver;
        out.push({ ...base, status: "not-applicable", text: reason });
        continue;
      }
      try {
        out.push(
          await explainOne(
            cand,
            candidates,
            nodes,
            provider,
            solveBaseline,
            withheld,
            locale,
            base,
          ),
        );
      } catch (e) {
        const down = unreachableCause(e);
        const text = down ? t.unreachable(down.pkg, down.detail) : t.lookupFailed(message(e));
        out.push({ ...base, status: "unexplainable", text });
      }
    }
  }
  return out;
}

async function explainOne(
  cand: Candidate,
  candidates: Map<RootDep, Candidate>,
  nodes: Record<string, MapNode>,
  provider: RegistryProvider,
  solveBaseline: () => Promise<SemverSolve>,
  withheld: (explanation: string) => string[],
  locale: "en" | "ja",
  base: { importer: string; name: string; current: string },
): Promise<DirectExplanation> {
  const t = T[locale];
  const { dep, cur } = cand;
  const name = dep.name;

  if ((await provider.chooseVersion(name, parseRange("*"))) === null) {
    return { ...base, status: "unexplainable", text: t.noData };
  }
  const higher = parseRange(`>${format(cur)}`);
  if ((await provider.chooseVersion(name, higher)) === null) {
    return { ...base, status: "latest" };
  }

  // When the declared set already fails under one version per package (pnpm installs
  // several copies instead), or because some name was withheld from the registry, a failure
  // with `>current` says nothing about this dependency.
  const baseline = await solveBaseline();
  if (!baseline.ok) {
    const names = withheld(baseline.explanation);
    const headline = names.length > 0 ? t.notChecked(names.join(", ")) : t.severalCopies;
    return {
      ...base,
      status: "unexplainable",
      text: `${headline}\n\n${t.baselineContext}\n${baseline.explanation}`,
    };
  }

  const rootDeps = new Map<string, SemverSet>();
  for (const c of candidates.values()) {
    if (c.dep === dep) rootDeps.set(c.dep.name, higher);
    else if (await isFetchable(provider, c.dep.name)) rootDeps.set(c.dep.name, c.range);
  }
  const result = await solve({ rootDeps, provider, locale });
  if (result.ok) {
    const v = result.solution.get(name);
    return v === undefined
      ? { ...base, status: "unexplainable", text: t.noVersion }
      : { ...base, status: "can-raise", maxVersion: format(v) };
  }

  // Failure: a higher copy already in the lockfile contradicts the "pinned" reading.
  for (const id of Object.keys(nodes)) {
    const n = nodes[id];
    if (!n || n.name !== name) continue;
    const v = tryParse(n.version);
    if (v && compare(v, cur) > 0) {
      return { ...base, status: "unexplainable", text: t.higherCopy(name, n.version) };
    }
  }
  return { ...base, status: "pinned", text: `${t.preface}\n\n${result.explanation}` };
}

/**
 * The solver walks transitive dependencies by name. `privateFilter` keeps back names whose
 * registry is not npmjs; this inner layer also keeps back a name when the lockfile places every
 * copy of it on a non-npm source (git, tarball, file, workspace, another registry). Such a
 * name reads as "no data", like a missing package, and is recorded in `withheld`.
 */
function npmSourceFetcher(
  fetcher: Fetcher,
  nodes: Record<string, MapNode>,
  withheld: Set<string>,
): Fetcher {
  const sources = new Map<string, boolean>(); // name -> some lockfile node is npm
  for (const id of Object.keys(nodes)) {
    const n = nodes[id];
    if (n) sources.set(n.name, (sources.get(n.name) ?? false) || n.source === "npm");
  }
  return async (pkg) => {
    if (sources.get(pkg) !== false) return fetcher(pkg);
    withheld.add(pkg);
    return null;
  };
}

/** Whether `text` names `pkg` as a whole package name (not as part of a longer one). */
function mentions(text: string, pkg: string): boolean {
  const escaped = pkg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\w@/.-])${escaped}(?![\\w/-]|\\.\\w)`).test(text);
}

/**
 * Other direct deps the registry has no data for are left out so they cannot sink this solve.
 * An unreachable registry is rethrown: leaving that dep out would make the solve look freer
 * than it is, so every dep whose answer depends on it is marked as affected instead.
 */
async function isFetchable(provider: RegistryProvider, name: string): Promise<boolean> {
  try {
    return (await provider.chooseVersion(name, parseRange("*"))) !== null;
  } catch (e) {
    if (unreachableCause(e) !== null) throw e;
    return false;
  }
}
