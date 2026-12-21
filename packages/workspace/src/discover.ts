import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { parse } from "pubgrub-ts-semver";
import { InputError } from "./errors.js";

/** A package found in the workspace. */
export interface WorkspacePackage {
  name: string;
  version: string;
  dependencies: Record<string, string>;
  dir: string;
}

export interface WorkspaceInfo {
  root: string;
  packages: WorkspacePackage[];
}

/**
 * Discover workspace packages under `rootDir` (pnpm-workspace.yaml or `workspaces`).
 * Throws {@link InputError} when `rootDir` is not a directory, on a `packages:` value that is
 * not a list, and on glob syntax it does not support (anything beyond `dir/*`, `dir/**`,
 * literal paths and `!pattern` exclusions).
 * A package without a valid semver version is still a workspace package, at `0.0.0`.
 */
export async function discoverWorkspace(rootDir: string): Promise<WorkspaceInfo> {
  const isDir = await stat(rootDir).then(
    (s) => s.isDirectory(),
    () => false,
  );
  if (!isDir) throw new InputError(`no such directory: ${rootDir}`);
  const patterns = await readPatterns(rootDir);
  const dirs = await resolveGlobs(rootDir, patterns);
  const found = await Promise.all(
    dirs.map(async (dir) => ({ dir, pkg: await readPackageJson(path.join(dir, "package.json")) })),
  );
  const packages: WorkspacePackage[] = [];
  for (const { dir, pkg } of found) {
    if (pkg && typeof pkg.name === "string") {
      packages.push({
        name: pkg.name,
        version: isSemver(pkg.version) ? pkg.version : "0.0.0",
        dependencies: isStringRecord(pkg.dependencies) ? pkg.dependencies : {},
        dir,
      });
    }
  }
  return { root: rootDir, packages };
}

async function readPatterns(rootDir: string): Promise<string[]> {
  const pnpm = await readTextOrNull(path.join(rootDir, "pnpm-workspace.yaml"));
  if (pnpm !== null) return parsePnpmPackages(pnpm);
  const rootPkg = await readPackageJson(path.join(rootDir, "package.json"));
  const ws = rootPkg?.workspaces;
  if (Array.isArray(ws)) return ws.filter((p): p is string => typeof p === "string");
  if (ws && typeof ws === "object" && Array.isArray((ws as { packages?: unknown }).packages)) {
    return (ws as { packages: unknown[] }).packages.filter(
      (p): p is string => typeof p === "string",
    );
  }
  return [];
}

/**
 * The string items of the top-level `packages:` key in pnpm-workspace.yaml: a block list
 * (`- item`) or a flow sequence (`["a/*", 'b']`, possibly over several lines). Other keys
 * are not read, so YAML this reader does not understand elsewhere in the file is harmless.
 */
function parsePnpmPackages(yaml: string): string[] {
  const lines = yaml.split(/\r?\n/);
  const at = lines.findIndex((line) => /^packages\s*:/.test(line));
  if (at < 0) return [];
  const inline = stripComment((lines[at] as string).replace(/^packages\s*:/, "")).trim();
  if (inline.startsWith("[")) {
    let flow = inline;
    for (let i = at + 1; !flow.endsWith("]") && i < lines.length; i++) {
      flow += ` ${stripComment(lines[i] as string).trim()}`;
    }
    if (!flow.endsWith("]"))
      throw new InputError("pnpm-workspace.yaml: unterminated packages: [...]");
    return splitFlow(flow.slice(1, -1)).map(unquote);
  }
  if (inline !== "") throw new InputError("pnpm-workspace.yaml: packages must be a list");
  const out: string[] = [];
  for (const line of lines.slice(at + 1)) {
    const text = stripComment(line).trim();
    if (text === "") continue;
    if (/^\S/.test(line) && !text.startsWith("-")) break; // next top-level key
    const item = /^-\s*(.*)$/.exec(text);
    if (!item) break;
    if (item[1]) out.push(unquote(item[1]));
  }
  return out;
}

/** Drop a `#` comment that is outside quotes and starts the line or follows a space. */
function stripComment(line: string): string {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote !== null) {
      if (c === quote) quote = null;
    } else if (c === "'" || c === '"') {
      quote = c;
    } else if (c === "#" && (i === 0 || /\s/.test(line[i - 1] as string))) {
      return line.slice(0, i);
    }
  }
  return line;
}

/** Split flow-sequence content on commas outside quotes. */
function splitFlow(inner: string): string[] {
  const parts: string[] = [];
  let quote: string | null = null;
  let cur = "";
  for (const c of inner) {
    if (quote !== null) {
      if (c === quote) quote = null;
    } else if (c === "'" || c === '"') {
      quote = c;
    } else if (c === ",") {
      parts.push(cur.trim());
      cur = "";
      continue;
    }
    cur += c;
  }
  if (cur.trim() !== "") parts.push(cur.trim());
  return parts;
}

function unquote(text: string): string {
  const t = text.trim();
  if (t.length >= 2 && (t[0] === "'" || t[0] === '"') && t.endsWith(t[0])) {
    const body = t.slice(1, -1);
    return t[0] === "'" ? body.replaceAll("''", "'") : body.replace(/\\(.)/g, "$1");
  }
  return t;
}

const SUPPORTED = 'supported: "dir/*", "dir/**", literal paths and "!pattern" exclusions';

/** A pattern as path segments; `*` and `**` are only accepted as whole segments. */
function toSegments(pattern: string): string[] {
  const segments = pattern
    .replace(/^\.\//, "")
    .split("/")
    .filter((s) => s !== "" && s !== ".");
  const bad = segments.some(
    (s) => /[{}[\]?]/.test(s) || (s.includes("*") && s !== "*" && s !== "**"),
  );
  if (bad) throw new InputError(`unsupported workspace pattern "${pattern}" (${SUPPORTED})`);
  return segments;
}

/** Resolve patterns to candidate directories, minus those matched by a `!pattern`. */
async function resolveGlobs(rootDir: string, patterns: string[]): Promise<string[]> {
  const include: string[][] = [];
  const exclude: string[][] = [];
  for (const pattern of patterns) {
    if (pattern.startsWith("!")) exclude.push(toSegments(pattern.slice(1)));
    else include.push(toSegments(pattern));
  }
  const dirs = new Set<string>();
  for (const segments of include) {
    for (const dir of await expand(rootDir, segments)) dirs.add(dir);
  }
  return [...dirs].filter((dir) => {
    const rel = path.relative(rootDir, dir).split(path.sep).filter(Boolean);
    return !exclude.some((segments) => matches(segments, rel));
  });
}

/**
 * Never entered by a wildcard: what pnpm 11's workspace reader ignores (node_modules,
 * bower_components); dot-directories are skipped as by any glob without `dot`.
 */
function isIgnored(name: string): boolean {
  return name.startsWith(".") || name === "node_modules" || name === "bower_components";
}

/** Directories under `base` that match `segments`; wildcards skip ignored directories. */
async function expand(base: string, segments: string[]): Promise<string[]> {
  const [head, ...rest] = segments;
  if (head === undefined) return [base];
  if (head !== "*" && head !== "**") return expand(path.join(base, head), rest);
  const entries = await readdir(base, { withFileTypes: true }).catch(() => []);
  const children = entries
    .filter((e) => e.isDirectory() && !isIgnored(e.name))
    .map((e) => path.join(base, e.name));
  const out = head === "**" ? await expand(base, rest) : [];
  for (const child of children) out.push(...(await expand(child, head === "**" ? segments : rest)));
  return out;
}

/** Whether path segments `rel` match pattern `segments` (`**` spans zero or more segments). */
function matches(segments: string[], rel: string[]): boolean {
  const [head, ...rest] = segments;
  if (head === undefined) return rel.length === 0;
  if (head === "**") {
    for (let i = 0; i <= rel.length; i++) if (matches(rest, rel.slice(i))) return true;
    return false;
  }
  const [first, ...more] = rel;
  if (first === undefined || (head !== "*" && head !== first)) return false;
  if (head === "*" && isIgnored(first)) return false;
  return matches(rest, more);
}

interface RawPackageJson {
  name?: unknown;
  version?: unknown;
  dependencies?: unknown;
  workspaces?: unknown;
}

async function readPackageJson(file: string): Promise<RawPackageJson | null> {
  const text = await readTextOrNull(file);
  if (text === null) return null;
  try {
    return JSON.parse(text) as RawPackageJson;
  } catch {
    return null;
  }
}

async function readTextOrNull(file: string): Promise<string | null> {
  try {
    return await readFile(file, "utf8");
  } catch {
    return null;
  }
}

function isSemver(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    parse(value);
    return true;
  } catch {
    return false;
  }
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return (
    typeof value === "object" &&
    value !== null &&
    Object.values(value).every((v) => typeof v === "string")
  );
}
