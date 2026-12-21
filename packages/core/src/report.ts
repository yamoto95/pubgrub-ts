import type { Incompatibility } from "./incompatibility.js";
import type { Term } from "./term.js";
import type { VersionSet } from "./version-set.js";

/** A derivation tree is just the root-cause incompatibility; its causes form the graph. */
export type DerivationTree<V, S extends VersionSet<V, S>> = Incompatibility<V, S>;

/** Phrase builders for one locale. Override any subset via `ReportOptions.templates`. */
export interface ReportTemplates {
  failed: string;
  term(pkg: string, range: string): string;
  rootDepends(dep: string, range: string): string;
  depends(depender: string, dependerRange: string, dep: string, depRange: string): string;
  noVersion(pkg: string, range: string): string;
  unavailable(pkg: string, range: string): string;
  forbidden(subject: string): string;
  requires(subject: string, requirement: string): string;
  because(cause1: string, cause2: string, conclusion: string): string;
  lineRef(text: string, line: number): string;
  lineMarker(text: string, line: number): string;
}

export interface ReportOptions {
  locale?: "en" | "ja";
  templates?: Partial<ReportTemplates>;
}

const EN: ReportTemplates = {
  failed: "version solving failed",
  term: (pkg, range) => `${pkg} ${range}`,
  rootDepends: (dep, range) => `the root project depends on ${dep} ${range}`,
  depends: (d, dr, dep, depr) => `${d} ${dr} depends on ${dep} ${depr}`,
  noVersion: (pkg, range) => `no version of ${pkg} satisfies ${range}`,
  unavailable: (pkg, range) => `${pkg} ${range} is unavailable`,
  forbidden: (s) => `${s} is forbidden`,
  requires: (s, r) => `${s} requires ${r}`,
  because: (c1, c2, conc) => `Because ${c1} and ${c2}, ${conc}.`,
  lineRef: (text, line) => `${text} (${line})`,
  lineMarker: (text, line) => `${text} (${line})`,
};

const JA: ReportTemplates = {
  failed: "バージョン解決に失敗しました",
  term: (pkg, range) => `${pkg} ${range}`,
  rootDepends: (dep, range) => `ルートが ${dep} ${range} に依存する`,
  depends: (d, dr, dep, depr) => `${d} ${dr} が ${dep} ${depr} に依存する`,
  noVersion: (pkg, range) => `${pkg} に ${range} を満たすバージョンが存在しない`,
  unavailable: (pkg, range) => `${pkg} ${range} は取得できない`,
  forbidden: (s) => `${s} は選択できない`,
  requires: (s, r) => `${s} は ${r} を必要とする`,
  because: (c1, c2, conc) => `${c1}、かつ ${c2} ため、${conc}。`,
  lineRef: (text, line) => `${text}（${line}）`,
  lineMarker: (text, line) => `${text}（${line}）`,
};

/** Render a root-cause incompatibility into a human-readable explanation. */
export function formatDerivation<V, S extends VersionSet<V, S>>(
  rootCause: DerivationTree<V, S>,
  opts: ReportOptions = {},
): string {
  const base = opts.locale === "ja" ? JA : EN;
  const t: ReportTemplates = { ...base, ...opts.templates };

  const counts = new Map<Incompatibility<V, S>, number>();
  countCauses(rootCause, counts, new Set());

  const lineNo = new Map<Incompatibility<V, S>, number>();
  const lines: string[] = [];
  let next = 1;

  const phrase = (inc: Incompatibility<V, S>): string => {
    if (inc.kind.type !== "derived") return humanizeExternal(inc, t);
    const existing = lineNo.get(inc);
    if (existing !== undefined) return t.lineRef(humanizeConclusion(inc, t), existing);
    explain(inc, false);
    const assigned = lineNo.get(inc);
    const conclusion = humanizeConclusion(inc, t);
    return assigned !== undefined ? t.lineRef(conclusion, assigned) : conclusion;
  };

  const explain = (inc: Incompatibility<V, S>, isRoot: boolean): void => {
    if (inc.kind.type !== "derived") return;
    const p1 = phrase(inc.kind.cause1);
    const p2 = phrase(inc.kind.cause2);
    const conclusion = isRoot ? t.failed : humanizeConclusion(inc, t);
    let line = t.because(p1, p2, conclusion);
    if ((counts.get(inc) ?? 0) >= 2 && !isRoot) {
      const n = next++;
      lineNo.set(inc, n);
      line = t.lineMarker(line, n);
    }
    lines.push(line);
  };

  explain(rootCause, true);
  return lines.join("\n");
}

function countCauses<V, S extends VersionSet<V, S>>(
  inc: Incompatibility<V, S>,
  counts: Map<Incompatibility<V, S>, number>,
  visited: Set<Incompatibility<V, S>>,
): void {
  if (inc.kind.type !== "derived") return;
  if (visited.has(inc)) return;
  visited.add(inc);
  for (const cause of [inc.kind.cause1, inc.kind.cause2]) {
    counts.set(cause, (counts.get(cause) ?? 0) + 1);
    countCauses(cause, counts, visited);
  }
}

function humanizeExternal<V, S extends VersionSet<V, S>>(
  inc: Incompatibility<V, S>,
  t: ReportTemplates,
): string {
  const kind = inc.kind;
  if (kind.type === "dependency") {
    const depTerm = inc.terms.get(kind.dependency);
    const depRange = depTerm ? depTerm.set.toString() : "*";
    const dependerTerm = inc.terms.get(kind.depender);
    if (!dependerTerm) return t.rootDepends(kind.dependency, depRange);
    return t.depends(kind.depender, dependerTerm.set.toString(), kind.dependency, depRange);
  }
  if (kind.type === "noVersions") {
    const term = inc.terms.get(kind.package);
    return t.noVersion(kind.package, term ? term.set.toString() : "*");
  }
  if (kind.type === "unavailable") {
    const term = inc.terms.get(kind.package);
    return t.unavailable(kind.package, term ? term.set.toString() : "*");
  }
  return t.failed; // derived: not reached via humanizeExternal
}

function humanizeConclusion<V, S extends VersionSet<V, S>>(
  inc: Incompatibility<V, S>,
  t: ReportTemplates,
): string {
  const subject = (pkg: string, term: Term<V, S>): string =>
    term.positive ? t.term(pkg, term.set.toString()) : `not ${t.term(pkg, term.set.toString())}`;
  const entries = [...inc.terms.entries()];
  if (entries.length === 0) return t.failed;
  if (entries.length === 1) {
    const [pkg, term] = entries[0] as [string, Term<V, S>];
    return t.forbidden(subject(pkg, term));
  }
  const positives = entries.filter(([, term]) => term.positive);
  const negatives = entries.filter(([, term]) => !term.positive);
  if (positives.length === 1 && negatives.length === 1) {
    const [pp, pt] = positives[0] as [string, Term<V, S>];
    const [np, nt] = negatives[0] as [string, Term<V, S>];
    return t.requires(t.term(pp, pt.set.toString()), t.term(np, nt.set.toString()));
  }
  return t.forbidden(entries.map(([pkg, term]) => subject(pkg, term)).join(", "));
}
