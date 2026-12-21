export {
  type CheckOutcome,
  type CommandOptions,
  check,
  type ExplainOutcome,
  explain,
  type FailureReason,
  type NotChecked,
  type PlanOutcome,
  plan,
} from "./commands.js";
export {
  discoverWorkspace,
  type WorkspaceInfo,
  type WorkspacePackage,
} from "./discover.js";
export { InputError } from "./errors.js";
export type { ExplainProgress } from "./map/explain-direct.js";
export { createFetchHttpGet } from "./map/http-get.js";
export type { HttpGet } from "./map/icons.js";
export { LockfileError } from "./map/lockfile.js";
export { type MapOptions, map } from "./map/map.js";
export type {
  DepKind,
  DirectExplanation,
  ExplanationStatus,
  MapModel,
  MapNode,
  MapRoot,
  RootDep,
  SourceKind,
} from "./map/model.js";
export { renderHtml } from "./map/render-html.js";
export {
  type Fetcher,
  type Packument,
  RegistryProvider,
  RegistryUnreachableError,
} from "./registry-provider.js";
export { type WorkspaceEntry, WorkspaceProvider } from "./workspace-provider.js";
