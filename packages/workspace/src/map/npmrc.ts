import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseYamlLite, type YamlValue } from "./yaml-lite.js";

export interface RegistryConfig {
  defaultRegistry: string;
  scopes: ReadonlyMap<string, string>;
}

/**
 * A YAML file's registry settings could not be understood. `partial` holds what every other
 * source said; it is only fit for work that sends nothing (such as `map --offline`). The
 * message names the files and leaves the remedy to the caller (`map` suggests `--offline`).
 */
export class RegistryConfigError extends Error {
  readonly partial: RegistryConfig;
  constructor(message: string, partial: RegistryConfig, options?: ErrorOptions) {
    super(message, options);
    this.name = "RegistryConfigError";
    this.partial = partial;
  }
}

/** The public npm registry, as registry URLs are normalized here (trailing slash). */
export const NPMJS = "https://registry.npmjs.org/";
const NPM_ENV_PREFIX = "npm_config_";
const PNPM_ENV_PREFIX = "pnpm_config_";
const SCOPE_KEY = /^(@[^:\s]+):registry$/;
const YAML_SCOPE = /^@[^:\s/]+$/;

type Settings = Partial<{ defaultRegistry: string; scopes: Map<string, string> }>;

function unquote(value: string): string {
  const v = value.trim();
  const first = v[0];
  if (v.length >= 2 && (first === '"' || first === "'") && v.endsWith(first)) {
    return v.slice(1, -1).trim();
  }
  return v;
}

function normalizeUrl(url: string): string {
  return url.endsWith("/") ? url : `${url}/`;
}

/** Adds one `registry` / `@scope:registry` setting to `out`; other keys are ignored. */
function addSetting(out: Settings, key: string, rawValue: string): void {
  const value = unquote(rawValue);
  if (value === "") return;
  if (key === "registry") {
    out.defaultRegistry = normalizeUrl(value);
    return;
  }
  const scope = SCOPE_KEY.exec(key)?.[1];
  if (scope !== undefined) {
    out.scopes ??= new Map();
    out.scopes.set(scope, normalizeUrl(value));
  }
}

/** Reads only `registry=` and `@scope:registry=`; every other line (tokens etc.) is dropped. */
export function parseNpmrc(text: string): Settings {
  const out: Settings = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#") || line.startsWith(";")) continue;
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    // npm's ini parser unquotes keys as well as values: `"@corp:registry"=...` is a setting.
    addSetting(out, unquote(line.slice(0, eq)), line.slice(eq + 1));
  }
  return out;
}

/** `<prefix>*` env vars with the prefix stripped and keys lower-cased (matched case-insensitively). */
function configEnv(env: Record<string, string | undefined>, prefix: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [rawKey, value] of Object.entries(env)) {
    const key = rawKey.toLowerCase();
    if (value !== undefined && key.startsWith(prefix)) out.set(key.slice(prefix.length), value);
  }
  return out;
}

function envSettings(vars: ReadonlyMap<string, string>): Settings {
  const out: Settings = {};
  for (const [key, value] of vars) addSetting(out, key, value);
  return out;
}

async function readIfExists(file: string): Promise<string | null> {
  try {
    return await readFile(file, "utf8");
  } catch (err) {
    // Fail closed: only a genuinely absent file counts as "no config".
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw err;
  }
}

/**
 * pnpm's config directory, as pnpm 11's own `getConfigDir`: `$XDG_CONFIG_HOME/pnpm`; else
 * `~/Library/Preferences/pnpm` on macOS; `%LOCALAPPDATA%\pnpm\config` on Windows;
 * else `~/.config/pnpm`.
 */
function pnpmConfigDir(
  homeDir: string,
  env: Record<string, string | undefined>,
  platform: NodeJS.Platform,
): string {
  const xdg = env.XDG_CONFIG_HOME;
  if (xdg !== undefined && xdg !== "") return path.join(xdg, "pnpm");
  if (platform === "darwin") return path.join(homeDir, "Library", "Preferences", "pnpm");
  const localAppData = env.LOCALAPPDATA;
  if (platform === "win32" && localAppData !== undefined && localAppData !== "") {
    return path.join(localAppData, "pnpm", "config");
  }
  return path.join(homeDir, ".config", "pnpm");
}

/** npm's global config: `npm_config_globalconfig`, else `<prefix>/etc/npmrc` when a prefix is set. */
function npmGlobalConfig(
  npmEnv: ReadonlyMap<string, string>,
  env: Record<string, string | undefined>,
): string | null {
  const named = npmEnv.get("globalconfig");
  if (named !== undefined && named !== "") return named;
  const prefix = npmEnv.get("prefix") || env.PREFIX;
  return prefix !== undefined && prefix !== "" ? path.join(prefix, "etc", "npmrc") : null;
}

interface YamlSettings extends Settings {
  npmrcAuthFile?: string;
}

function isYamlMap(v: YamlValue | undefined): v is { [key: string]: YamlValue } {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** `registry` / `registries` (and `npmrcAuthFile`) of a pnpm YAML file; problems go to `errors`. */
async function readYamlSettings(file: string, errors: string[]): Promise<YamlSettings> {
  const text = await readIfExists(file);
  // A file that cannot hold the keys read here is not parsed (an escaped key needs a backslash).
  if (text === null || !/registr|npmrcAuthFile|\\/.test(text)) return {};
  let doc: { [key: string]: YamlValue };
  try {
    doc = parseYamlLite(text);
  } catch (err) {
    errors.push(`${file}: ${err instanceof Error ? err.message : String(err)}`);
    return {};
  }
  const out: YamlSettings = {};
  const registry = Object.hasOwn(doc, "registry") ? doc.registry : null;
  if (typeof registry === "string") addSetting(out, "registry", registry);
  else if (registry !== null && registry !== undefined) {
    errors.push(`${file}: "registry" is not a URL`);
  }
  const registries = Object.hasOwn(doc, "registries") ? doc.registries : null;
  if (isYamlMap(registries)) {
    for (const [key, url] of Object.entries(registries)) {
      if (url === null) continue;
      if (typeof url !== "string" || (key !== "default" && !YAML_SCOPE.test(key))) {
        errors.push(`${file}: "registries.${key}" is not "default" or "@scope" mapped to a URL`);
      } else {
        addSetting(out, key === "default" ? "registry" : `${key}:registry`, url);
      }
    }
  } else if (registries !== null && registries !== undefined) {
    errors.push(`${file}: "registries" is not a map of "default" / "@scope" to URLs`);
  }
  const authFile = Object.hasOwn(doc, "npmrcAuthFile") ? doc.npmrcAuthFile : null;
  if (typeof authFile === "string" && authFile !== "") out.npmrcAuthFile = authFile;
  return out;
}

/** `~/` expanded against `homeDir`, as pnpm does for the auth file path. */
function expandHome(file: string, homeDir: string): string {
  return file.startsWith("~/") || file.startsWith("~\\") ? path.join(homeDir, file.slice(2)) : file;
}

function nonEmpty(value: string | undefined): string | undefined {
  return value !== undefined && value !== "" ? value : undefined;
}

/**
 * Registry settings from every place npm and pnpm (10 / 11) keep them, lowest to highest
 * precedence: npm global config, pnpm `<configDir>/rc` (pnpm 10), the user `.npmrc` (npm's and
 * pnpm's choice of file), `<configDir>/auth.ini`, project `.npmrc`, `<configDir>/config.yaml`,
 * `<rootDir>/pnpm-workspace.yaml`, `npm_config_*` and then `pnpm_config_*` environment variables.
 *
 * Merging is conservative (fail closed): once a source maps a scope, or the default, to a
 * registry other than npmjs, a later source mapping it back to npmjs is ignored. Precedence
 * only picks which non-npmjs URL is kept.
 *
 * @throws {RegistryConfigError} when a YAML file's registry settings cannot be understood.
 */
export async function readRegistryConfig(
  rootDir: string,
  homeDir: string,
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
): Promise<RegistryConfig> {
  let defaultRegistry = NPMJS;
  const scopes = new Map<string, string>();
  const merge = (prev: string | undefined, next: string): string =>
    prev !== undefined && prev !== NPMJS && next === NPMJS ? prev : next;
  const apply = (s: Settings): void => {
    if (s.defaultRegistry !== undefined)
      defaultRegistry = merge(defaultRegistry, s.defaultRegistry);
    for (const [scope, url] of s.scopes ?? []) scopes.set(scope, merge(scopes.get(scope), url));
  };

  const npmEnv = configEnv(env, NPM_ENV_PREFIX);
  const pnpmEnv = configEnv(env, PNPM_ENV_PREFIX);
  const configDir = pnpmConfigDir(homeDir, env, platform);
  const errors: string[] = [];
  const globalYaml = await readYamlSettings(path.join(configDir, "config.yaml"), errors);
  const workspaceYaml = await readYamlSettings(path.join(rootDir, "pnpm-workspace.yaml"), errors);

  const homeNpmrc = path.join(homeDir, ".npmrc");
  const npmUserConfig = nonEmpty(npmEnv.get("userconfig")) ?? homeNpmrc;
  const pnpmUserConfig = expandHome(
    nonEmpty(pnpmEnv.get("npmrc_auth_file")) ??
      nonEmpty(pnpmEnv.get("userconfig")) ??
      globalYaml.npmrcAuthFile ??
      npmUserConfig,
    homeDir,
  );
  const globalConfig = npmGlobalConfig(npmEnv, env);
  const files = [
    ...(globalConfig !== null ? [globalConfig] : []),
    path.join(configDir, "rc"),
    ...new Set([npmUserConfig, pnpmUserConfig]),
    path.join(configDir, "auth.ini"),
    path.join(rootDir, ".npmrc"),
  ];
  for (const file of files) {
    const text = await readIfExists(file);
    if (text !== null) apply(parseNpmrc(text));
  }
  apply(globalYaml);
  apply(workspaceYaml);
  apply(envSettings(npmEnv));
  apply(envSettings(pnpmEnv));

  const config = { defaultRegistry, scopes };
  if (errors.length > 0) {
    throw new RegistryConfigError(
      `Registry settings could not be understood:\n  ${errors.join("\n  ")}\n` +
        "They decide which package names may be sent to registry.npmjs.org, so nothing is " +
        "sent until they are fixed.",
      config,
    );
  }
  return config;
}

export function isPublicNpm(name: string, config: RegistryConfig): boolean {
  const scope = name.startsWith("@") ? name.slice(0, name.indexOf("/")) : undefined;
  const resolved =
    (scope !== undefined ? config.scopes.get(scope) : undefined) ?? config.defaultRegistry;
  return resolved === NPMJS;
}
