export {
  Incompatibility,
  type IncompatibilityKind,
  type SolutionRelation,
} from "./incompatibility.js";
export { type OfflineEntry, OfflineProvider } from "./offline-provider.js";
export type { Assignment } from "./partial-solution.js";
export { PartialSolution } from "./partial-solution.js";
export type { Dependencies, DependencyProvider, Unavailable } from "./provider.js";
export { countContained, highestContained } from "./provider-utils.js";
export type { Bound, Compare, Interval } from "./ranges.js";
export { Ranges } from "./ranges.js";
export {
  type DerivationTree,
  formatDerivation,
  type ReportOptions,
  type ReportTemplates,
} from "./report.js";
export {
  ProviderError,
  type SolveOptions,
  type SolveResult,
  solve,
} from "./solver.js";
export { type Relation, Term } from "./term.js";
export type { VersionSet } from "./version-set.js";
export { type DependencyGroup, widenDependencies } from "./widen.js";
