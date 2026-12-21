import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Fetcher } from "../registry-provider.js";
import { type ExplainProgress, explainDirectDeps } from "./explain-direct.js";
import { fetchIcons, type HttpGet } from "./icons.js";
import { buildMapGraph, LockfileError } from "./lockfile.js";
import type { MapModel, MapRoot } from "./model.js";
import { type RegistryConfig, RegistryConfigError, readRegistryConfig } from "./npmrc.js";

export interface MapOptions {
  rootDir: string;
  /** Required unless `offline` is true (offline nothing is fetched). */
  fetcher?: Fetcher;
  locale?: "en" | "ja";
  offline?: boolean;
  /** When given, owner avatars are fetched through it (registry.npmjs.org + avatars.githubusercontent.com). */
  icons?: HttpGet;
  /** Defaults to `os.homedir()`; used to find the user `.npmrc` and pnpm's config directory. */
  homeDir?: string;
  /** Defaults to `process.env`; read for `npm_config_*` / `pnpm_config_*` registry settings. */
  env?: NodeJS.ProcessEnv;
  /** Defaults to `process.platform`; decides where pnpm's config directory is. */
  platform?: NodeJS.Platform;
  /** Called before each importer's direct dependencies are explained (not called offline). */
  onProgress?: (progress: ExplainProgress) => void;
  now?: () => Date;
}

const DECLARATION_FIELDS = ["dependencies", "devDependencies", "optionalDependencies"] as const;

const T = {
  en: {
    mismatch: (imp: string, name: string, pkg: string, lock: string) =>
      `${imp}: "${name}" is ${pkg} in package.json but ${lock} in pnpm-lock.yaml`,
    notInLock: (imp: string, name: string) =>
      `${imp}: "${name}" is in package.json but not in pnpm-lock.yaml`,
    notInPackageJson: (imp: string, name: string) =>
      `${imp}: "${name}" is in pnpm-lock.yaml but not in package.json`,
    unreadable: (imp: string) => `${imp}: package.json could not be read`,
  },
  ja: {
    mismatch: (imp: string, name: string, pkg: string, lock: string) =>
      `${imp}: "${name}" は package.json では ${pkg} ですが pnpm-lock.yaml では ${lock} です`,
    notInLock: (imp: string, name: string) =>
      `${imp}: "${name}" は package.json にありますが pnpm-lock.yaml にありません`,
    notInPackageJson: (imp: string, name: string) =>
      `${imp}: "${name}" は pnpm-lock.yaml にありますが package.json にありません`,
    unreadable: (imp: string) => `${imp}: package.json を読めませんでした`,
  },
} as const;

async function readDeclared(
  rootDir: string,
  importer: string,
): Promise<Map<string, string> | null> {
  const dir = path.resolve(rootDir, importer);
  const rel = path.relative(path.resolve(rootDir), dir);
  if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
  try {
    const json: unknown = JSON.parse(await readFile(path.join(dir, "package.json"), "utf8"));
    if (typeof json !== "object" || json === null || Array.isArray(json)) return null;
    const declared = new Map<string, string>();
    for (const field of DECLARATION_FIELDS) {
      const section = (json as Record<string, unknown>)[field];
      if (typeof section !== "object" || section === null || Array.isArray(section)) continue;
      for (const [name, spec] of Object.entries(section)) {
        if (typeof spec === "string") declared.set(name, spec);
      }
    }
    return declared;
  } catch {
    return null;
  }
}

async function driftWarnings(
  rootDir: string,
  roots: MapRoot[],
  locale: "en" | "ja",
): Promise<string[]> {
  const t = T[locale];
  const warnings: string[] = [];
  for (const root of roots) {
    const declared = await readDeclared(rootDir, root.importer);
    if (declared === null) {
      warnings.push(t.unreadable(root.importer));
      continue;
    }
    const locked = new Map(root.deps.map((d) => [d.name, d.specifier] as const));
    for (const [name, spec] of declared) {
      const lockSpec = locked.get(name);
      if (lockSpec === undefined) warnings.push(t.notInLock(root.importer, name));
      else if (lockSpec !== spec) warnings.push(t.mismatch(root.importer, name, spec, lockSpec));
    }
    for (const name of locked.keys()) {
      if (!declared.has(name)) warnings.push(t.notInPackageJson(root.importer, name));
    }
  }
  return warnings;
}

export async function map(opts: MapOptions): Promise<MapModel> {
  const { rootDir, fetcher, icons } = opts;
  const locale = opts.locale ?? "en";
  const offline = opts.offline ?? false;
  if (offline && icons !== undefined) {
    throw new Error("--offline and --icons cannot be combined: icons need network access");
  }
  if (!offline && fetcher === undefined) {
    throw new Error("map needs a fetcher unless it runs offline");
  }

  let lockText: string;
  try {
    lockText = await readFile(path.join(rootDir, "pnpm-lock.yaml"), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      throw new LockfileError(
        "pnpm-lock.yaml not found: the dependency map needs a pnpm lockfile (npm and yarn lockfiles are not supported)",
        { cause: err },
      );
    }
    throw err;
  }

  let config: RegistryConfig;
  try {
    config = await readRegistryConfig(
      rootDir,
      opts.homeDir ?? os.homedir(),
      opts.env ?? process.env,
      opts.platform ?? process.platform,
    );
  } catch (err) {
    if (!(err instanceof RegistryConfigError)) throw err;
    if (!offline) {
      throw new RegistryConfigError(
        `${err.message} To work without the network, use \`map --offline\`.`,
        err.partial,
        { cause: err },
      );
    }
    // Offline nothing is sent, so settings that cannot be understood only affect source labels.
    config = err.partial;
  }
  const graph = buildMapGraph(lockText, config);
  const warnings = await driftWarnings(rootDir, graph.roots, locale);

  const explanations =
    offline || fetcher === undefined
      ? []
      : await explainDirectDeps({
          roots: graph.roots,
          nodes: graph.nodes,
          fetcher,
          registryConfig: config,
          locale,
          ...(opts.onProgress !== undefined ? { onProgress: opts.onProgress } : {}),
        });

  let nodes = graph.nodes;
  let iconMap: Record<string, string> = {};
  if (icons !== undefined) {
    const result = await fetchIcons(graph.nodes, icons);
    nodes = result.nodes;
    iconMap = result.icons;
  }

  return {
    generatedAt: (opts.now?.() ?? new Date()).toISOString(),
    roots: graph.roots,
    nodes,
    explanations,
    offline,
    icons: iconMap,
    warnings,
  };
}
