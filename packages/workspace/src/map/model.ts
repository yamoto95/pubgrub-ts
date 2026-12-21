export type DepKind = "prod" | "dev" | "optional";
export type SourceKind = "npm" | "registry" | "git" | "tarball" | "file" | "workspace";

export interface MapNode {
  /** Snapshot key including the peer suffix; workspace packages are "workspace:<importerPath>". */
  id: string;
  name: string;
  /** Display version with the peer suffix stripped; "" for workspace packages (package.json is not read). */
  version: string;
  source: SourceKind;
  /** The `packages` entry declares at least one of cpu / os / libc. */
  platformSpecific: boolean;
  /** GitHub owner name, filled in by the icon step when `--icons` is given. */
  iconOwner?: string;
  /** Child node ids (dependencies + optionalDependencies). */
  deps: string[];
  /** Parent node ids, or "importer:<path>" for a root dependency. */
  requiredBy: string[];
}

export interface RootDep {
  id: string;
  name: string;
  kind: DepKind;
  specifier: string;
  /** For `catalog:` / `catalog:<name>` specifiers: the catalog entry's specifier from the lockfile. */
  catalogSpecifier?: string;
}

export interface MapRoot {
  importer: string;
  deps: RootDep[];
}

export type ExplanationStatus =
  | "can-raise"
  | "pinned"
  | "latest"
  | "unexplainable"
  | "not-applicable";

export interface DirectExplanation {
  importer: string;
  name: string;
  current: string;
  status: ExplanationStatus;
  /** Set when status is "can-raise". */
  maxVersion?: string;
  /** Solver explanation when "pinned"; the reason when "unexplainable" / "not-applicable". */
  text?: string;
}

export interface MapModel {
  /** ISO 8601. */
  generatedAt: string;
  roots: MapRoot[];
  nodes: Record<string, MapNode>;
  explanations: DirectExplanation[];
  offline: boolean;
  /** GitHub owner name -> data URI (empty without `--icons`). */
  icons: Record<string, string>;
  warnings: string[];
}
