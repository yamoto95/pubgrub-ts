import path from "node:path";
import type { DepKind, MapModel, MapNode, MapRoot, RootDep, SourceKind } from "./model.js";
import { isPublicNpm, type RegistryConfig } from "./npmrc.js";
import { parseYamlLite, YamlLiteError, type YamlValue } from "./yaml-lite.js";

export class LockfileError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "LockfileError";
  }
}

type YamlMap = { [key: string]: YamlValue };

const NPMJS = "https://registry.npmjs.org/";
const PACKAGE_NAME = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/i;
const DEP_FIELDS: ReadonlyArray<[string, DepKind]> = [
  ["dependencies", "prod"],
  ["devDependencies", "dev"],
  ["optionalDependencies", "optional"],
];
const CHILD_FIELDS = ["dependencies", "optionalDependencies"];

function isMap(value: YamlValue | undefined): value is YamlMap {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Lockfile keys are untrusted: read own properties only, never Object.prototype members. */
function own(map: YamlMap, key: string): YamlValue | undefined {
  return Object.hasOwn(map, key) ? map[key] : undefined;
}

function mapAt(map: YamlMap, key: string, where: string): YamlMap {
  const value = own(map, key);
  if (value === undefined || value === null) return {};
  if (!isMap(value)) throw new LockfileError(`${where}${key} must be a map`);
  return value;
}

/**
 * Index of the `@` separating name and version: the first one after index 0 that is
 * outside parentheses. Names never contain `@` past the scope marker, while versions can
 * (`git+ssh://git@host/...`, peer suffixes), so the first such `@` is the separator.
 */
function separatorIndex(key: string): number {
  let depth = 0;
  for (let i = 1; i < key.length; i++) {
    const c = key[i];
    if (c === "(") depth++;
    else if (c === ")") depth = Math.max(0, depth - 1);
    else if (c === "@" && depth === 0) return i;
  }
  return -1;
}

/** Drop every parenthesised peer suffix, nested ones included. */
function stripPeers(version: string): string {
  let out = "";
  let depth = 0;
  for (const c of version) {
    if (c === "(") depth++;
    else if (c === ")") depth = Math.max(0, depth - 1);
    else if (depth === 0) out += c;
  }
  return out;
}

function splitKey(key: string): { name: string; version: string } {
  const at = separatorIndex(key);
  if (at < 0) return { name: key, version: "" };
  return { name: key.slice(0, at), version: stripPeers(key.slice(at + 1)) };
}

function classify(name: string, pkg: YamlValue | undefined, config: RegistryConfig): SourceKind {
  const byName: SourceKind = isPublicNpm(name, config) ? "npm" : "registry";
  const resolution = isMap(pkg) ? own(pkg, "resolution") : undefined;
  if (!isMap(resolution)) return byName;
  const type = own(resolution, "type");
  if (type === "git") return "git";
  if (type === "directory" || Object.hasOwn(resolution, "directory")) return "file";
  const tarball = own(resolution, "tarball");
  if (typeof tarball === "string" && !tarball.startsWith(NPMJS)) return "tarball";
  return byName;
}

function isPlatformSpecific(pkg: YamlValue | undefined): boolean {
  return isMap(pkg) && ["cpu", "os", "libc"].some((k) => Object.hasOwn(pkg, k));
}

export function buildMapGraph(
  lockText: string,
  config: RegistryConfig,
): Pick<MapModel, "roots" | "nodes"> {
  let doc: YamlMap;
  try {
    doc = parseYamlLite(lockText);
  } catch (err) {
    if (err instanceof YamlLiteError) {
      throw new LockfileError(`cannot parse pnpm-lock.yaml: ${err.message}`, { cause: err });
    }
    throw err;
  }
  const lockfileVersion = own(doc, "lockfileVersion");
  if (lockfileVersion !== "9.0") {
    const actual = lockfileVersion === undefined ? "(missing)" : `'${String(lockfileVersion)}'`;
    throw new LockfileError(`unsupported pnpm lockfileVersion ${actual}; only '9.0' is supported`);
  }
  const importers = mapAt(doc, "importers", "");
  const packages = mapAt(doc, "packages", "");
  const snapshots = mapAt(doc, "snapshots", "");
  const catalogs = mapAt(doc, "catalogs", "");

  /** `catalog:` (the `default` catalog) or `catalog:<name>` -> that catalog entry's specifier. */
  const catalogSpecifier = (name: string, specifier: string): string | undefined => {
    if (!specifier.startsWith("catalog:")) return undefined;
    const catalog = own(catalogs, specifier.slice("catalog:".length) || "default");
    const entry = isMap(catalog) ? own(catalog, name) : undefined;
    const resolved = isMap(entry) ? own(entry, "specifier") : undefined;
    return typeof resolved === "string" ? resolved : undefined;
  };

  const nodes: Record<string, MapNode> = Object.create(null);

  const packageNode = (id: string): MapNode => {
    const existing = nodes[id];
    if (existing) return existing;
    const { name, version } = splitKey(id);
    const pkg = own(packages, version === "" ? id : `${name}@${version}`);
    const node: MapNode = {
      id,
      name,
      version,
      source: classify(name, pkg, config),
      platformSpecific: isPlatformSpecific(pkg),
      deps: [],
      requiredBy: [],
    };
    nodes[id] = node;
    return node;
  };

  const localNode = (id: string, name: string, source: SourceKind): MapNode => {
    const existing = nodes[id];
    if (existing) return existing;
    const node: MapNode = {
      id,
      name,
      version: "",
      source,
      platformSpecific: false,
      deps: [],
      requiredBy: [],
    };
    nodes[id] = node;
    return node;
  };

  /** Resolve a dependency value (`version` field or snapshot dep) to its node. */
  const resolveDep = (name: string, value: string, base: string): MapNode => {
    if (value.startsWith("link:")) {
      const target = path.posix.join(base, value.slice("link:".length));
      return Object.hasOwn(importers, target)
        ? localNode(`workspace:${target}`, name, "workspace")
        : localNode(`link:${target}`, name, "file");
    }
    const at = separatorIndex(value);
    const isAlias = at > 0 && PACKAGE_NAME.test(value.slice(0, at));
    return packageNode(isAlias ? value : `${name}@${value}`);
  };

  const addEdge = (parentId: string, child: MapNode): void => {
    const parent = nodes[parentId];
    if (parent && !parent.deps.includes(child.id)) parent.deps.push(child.id);
    if (!child.requiredBy.includes(parentId)) child.requiredBy.push(parentId);
  };

  for (const key of Object.keys(snapshots)) packageNode(key);
  for (const [key, snapshot] of Object.entries(snapshots)) {
    if (!isMap(snapshot)) continue;
    for (const field of CHILD_FIELDS) {
      for (const [name, value] of Object.entries(mapAt(snapshot, field, `snapshots[${key}].`))) {
        if (typeof value !== "string") {
          throw new LockfileError(`snapshots[${key}].${field}[${name}] must be a string`);
        }
        // Snapshot links are relative to the lockfile root.
        addEdge(key, resolveDep(name, value, "."));
      }
    }
  }

  const roots: MapRoot[] = [];
  const runtimeChildren = new Map<string, MapNode[]>();
  for (const [importer, entry] of Object.entries(importers)) {
    const deps: RootDep[] = [];
    const children: MapNode[] = [];
    if (entry !== null && !isMap(entry)) {
      throw new LockfileError(`importers[${importer}] must be a map`);
    }
    for (const [field, kind] of DEP_FIELDS) {
      const where = `importers[${importer}].`;
      for (const [name, dep] of Object.entries(mapAt(entry ?? {}, field, where))) {
        const specifier = isMap(dep) ? own(dep, "specifier") : undefined;
        const version = isMap(dep) ? own(dep, "version") : undefined;
        if (typeof specifier !== "string" || typeof version !== "string") {
          throw new LockfileError(`${where}${field}[${name}] needs a specifier and a version`);
        }
        const node = resolveDep(name, version, importer);
        addEdge(`importer:${importer}`, node);
        const fromCatalog = catalogSpecifier(name, specifier);
        deps.push({
          id: node.id,
          name,
          kind,
          specifier,
          ...(fromCatalog !== undefined ? { catalogSpecifier: fromCatalog } : {}),
        });
        if (kind !== "dev") children.push(node);
      }
    }
    roots.push({ importer, deps });
    runtimeChildren.set(importer, children);
  }

  // A linked workspace package pulls in its importer's runtime (non-dev) dependencies.
  for (const [importer, children] of runtimeChildren) {
    const id = `workspace:${importer}`;
    if (nodes[id]) for (const child of children) addEdge(id, child);
  }

  return { roots, nodes };
}
