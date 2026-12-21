import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  type CheckOutcome,
  type CommandOptions,
  check,
  explain,
  type NotChecked,
  type PlanOutcome,
  plan,
} from "./commands.js";
import { InputError } from "./errors.js";
import { createFetchHttpGet } from "./map/http-get.js";
import { map } from "./map/map.js";
import { RegistryConfigError } from "./map/npmrc.js";
import { renderHtml } from "./map/render-html.js";
import {
  type Fetcher,
  type Packument,
  RegistryUnreachableError,
  unreachableCause,
} from "./registry-provider.js";

/** Where the CLI reads and writes; `process` in production, fakes in tests. */
export interface CliIo {
  /** Receives text that already ends in a newline. */
  stdout: (s: string) => void;
  /** Receives text that already ends in a newline. */
  stderr: (s: string) => void;
  cwd: string;
  env: Record<string, string | undefined>;
  homeDir: string;
  platform: NodeJS.Platform;
}

const TIMEOUT_MS = 30_000;

/**
 * The CLI's {@link Fetcher}: the abbreviated packument from registry.npmjs.org. `null` only on
 * 404; any other failure throws {@link RegistryUnreachableError}.
 */
export const registryFetcher: Fetcher = async (pkg) => {
  let res: Response;
  try {
    res = await fetch(`https://registry.npmjs.org/${escapeName(pkg)}`, {
      headers: { accept: "application/vnd.npm.install-v1+json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new RegistryUnreachableError(pkg, describeFetchError(err));
  }
  if (res.status === 404) return null;
  if (!res.ok) throw new RegistryUnreachableError(pkg, `HTTP ${res.status}`);
  try {
    const data = (await res.json()) as { versions?: Packument["versions"] };
    return { versions: data.versions ?? {} };
  } catch (err) {
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    const detail = describeFetchError(err);
    throw new RegistryUnreachableError(pkg, timedOut ? detail : `unreadable response (${detail})`);
  }
};

/** A package name as npm puts it in a registry URL: `@scope%2Fname`, or the encoded name. */
function escapeName(pkg: string): string {
  return pkg.startsWith("@") ? `@${encodeURIComponent(pkg.slice(1))}` : encodeURIComponent(pkg);
}

function describeFetchError(err: unknown): string {
  if (err instanceof Error && err.name === "TimeoutError") {
    return `no answer within ${TIMEOUT_MS / 1000}s`;
  }
  const msg = err instanceof Error ? err.message : String(err);
  const cause = err instanceof Error ? err.cause : undefined;
  const code =
    typeof cause === "object" && cause !== null && "code" in cause ? cause.code : undefined;
  return typeof code === "string" ? `${msg} (${code})` : msg;
}

const USAGE_LINE = "usage: pubgrub-ts-workspace <check|plan|explain|map> [options]";

const HELP = `${USAGE_LINE}

commands:
  check               are all workspace packages' dependencies satisfiable together?
  plan <pkg>@<range>  what-if: replace the declared range of <pkg> and check again
  explain <pkg>       which version <pkg> resolves to, and who requires it
  map                 write an HTML dependency map from pnpm-lock.yaml

options:
  --cwd <dir>    the workspace root (default: the current directory)
  --json         machine-readable output (check, plan, map)
  --ja           Japanese explanations where available
  -h, --help     show this help
  -v, --version  show the version

map options:
  --out <file>   output file, relative to the current directory
                 (default: dependency-map.html in the --cwd directory)
  --offline      no network at all (no solver explanations)
  --icons        fetch owner avatars; this tells GitHub (avatars.githubusercontent.com)
                 the owners of your dependency packages, and registry.npmjs.org their manifests

exit codes:
  check, plan, explain  0 satisfiable (for what was checked), 1 not satisfiable, no
                        workspace packages, or another error, 2 bad usage,
                        3 registry.npmjs.org could not be reached
  map                   0 written, 1 lockfile or file error, 2 bad usage
`;

class UsageError extends Error {}

/**
 * Run the CLI with `argv` (without the node and script paths) and return the exit code.
 * Nothing here touches `process`: output goes through `io`, and `fetcher` defaults to
 * {@link registryFetcher}.
 */
export async function runCli(
  argv: string[],
  io: CliIo,
  fetcher: Fetcher = registryFetcher,
): Promise<number> {
  const out = (line: string) => io.stdout(`${line}\n`);
  const err = (line: string) => io.stderr(`${line}\n`);
  let command: string | undefined;
  try {
    const { values, positionals } = parseCommandLine(argv);
    if (values.help) {
      io.stdout(HELP);
      return 0;
    }
    if (values.version) {
      out(await ownVersion());
      return 0;
    }
    command = positionals[0];
    const rootDir = path.resolve(io.cwd, values.cwd ?? ".");
    const isDir = await stat(rootDir).then(
      (s) => s.isDirectory(),
      () => false,
    );
    if (command !== undefined && !isDir) throw new UsageError(`no such directory: ${rootDir}`);
    const opts: CommandOptions = {
      rootDir,
      fetcher,
      locale: values.ja ? "ja" : "en",
      homeDir: io.homeDir,
      env: io.env,
      platform: io.platform,
    };

    if (command === "check") return printCheck(await check(opts), values.json, out, err);
    if (command === "plan") {
      const target = positionals[1];
      if (!target) throw new UsageError("plan needs <pkg>@<range>");
      return printCheck(await plan(opts, target), values.json, out, err);
    }
    if (command === "explain") {
      const pkg = positionals[1];
      if (!pkg) throw new UsageError("explain needs <pkg>");
      const outcome = await explain(opts, pkg);
      printNotChecked(outcome, err);
      if (outcome.ok) {
        out(outcome.message);
        return 0;
      }
      err(outcome.explanation);
      return 1;
    }
    if (command === "map") return await runMap(opts, values, io, out, err);
    throw new UsageError(
      command === undefined ? "no command given" : `unknown command "${command}"`,
    );
  } catch (error) {
    if (error instanceof UsageError || error instanceof InputError) {
      err(error.message);
      err(`${USAGE_LINE}  (see --help)`);
      return 2;
    }
    if (error instanceof RegistryConfigError) {
      err(error.message);
      if (command !== "map") {
        err(
          "check, plan and explain have no offline mode: fix the file named above, or remove " +
            "its registry settings, and run again.",
        );
      }
      return 2;
    }
    const unreachable = unreachableCause(error);
    if (unreachable !== null) {
      err(unreachable.message);
      return 3;
    }
    err(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

function parseCommandLine(argv: string[]) {
  try {
    return parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        json: { type: "boolean", default: false },
        ja: { type: "boolean", default: false },
        cwd: { type: "string" },
        out: { type: "string" },
        offline: { type: "boolean", default: false },
        icons: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
        version: { type: "boolean", short: "v", default: false },
      },
    });
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
}

/** The version in this package's own package.json (`../package.json` from src/ and dist/). */
async function ownVersion(): Promise<string> {
  const text = await readFile(new URL("../package.json", import.meta.url), "utf8");
  return (JSON.parse(text) as { version: string }).version;
}

async function runMap(
  opts: CommandOptions,
  values: { json: boolean; out?: string | undefined; offline: boolean; icons: boolean },
  io: CliIo,
  out: (line: string) => void,
  err: (line: string) => void,
): Promise<number> {
  if (values.offline && values.icons) {
    throw new UsageError("--offline and --icons cannot be combined");
  }
  const model = await map({
    rootDir: opts.rootDir,
    ...(values.offline ? {} : { fetcher: opts.fetcher }),
    ...(opts.locale !== undefined ? { locale: opts.locale } : {}),
    offline: values.offline,
    ...(values.icons ? { icons: createFetchHttpGet() } : {}),
    homeDir: io.homeDir,
    env: io.env,
    platform: io.platform,
    onProgress: ({ importer, index, total }) => err(`explaining ${importer} (${index}/${total})…`),
  });
  if (values.json) {
    out(JSON.stringify(model, null, 2));
    return 0;
  }
  const file =
    values.out !== undefined
      ? path.resolve(io.cwd, values.out)
      : path.join(opts.rootDir, "dependency-map.html");
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, renderHtml(model, opts.locale ?? "en"));
  out(file);
  out(`${Object.keys(model.nodes).length} packages / ${model.warnings.length} warnings`);
  return 0;
}

/** The stderr lines for what was left out of the solve; nothing when everything was checked. */
function printNotChecked(outcome: NotChecked, err: (line: string) => void): void {
  const { unchecked, skipped, nonNpmjsDefaultRegistry } = outcome;
  if (nonNpmjsDefaultRegistry !== null) {
    err(
      `the default registry is ${nonNpmjsDefaultRegistry}, not registry.npmjs.org: ` +
        "unscoped dependencies are not checked",
    );
  }
  if (unchecked.length > 0) err(`not checked (not on registry.npmjs.org): ${unchecked.join(", ")}`);
  if (skipped.length > 0) err(`not checked (unsupported spec): ${skipped.join(", ")}`);
}

function printCheck(
  outcome: CheckOutcome | PlanOutcome,
  json: boolean,
  out: (line: string) => void,
  err: (line: string) => void,
): number {
  const overridden = "overridden" in outcome ? { overridden: outcome.overridden } : {};
  printNotChecked(outcome, err);
  if (json) {
    const payload = outcome.ok
      ? { ok: true, solution: Object.fromEntries(outcome.solution) }
      : { ok: false, explanation: outcome.explanation };
    const notChecked = { unchecked: outcome.unchecked, skipped: outcome.skipped };
    out(JSON.stringify({ ...payload, ...notChecked, ...overridden }, null, 2));
    return outcome.ok ? 0 : 1;
  }
  if (overridden.overridden !== undefined && overridden.overridden.length > 0) {
    err(`replaced the declared range in: ${overridden.overridden.join(", ")}`);
  }
  if (outcome.ok) {
    const notChecked = outcome.unchecked.length + outcome.skipped.length;
    out(
      notChecked > 0
        ? `✓ satisfiable for the checked dependencies; ${notChecked} not checked`
        : "✓ workspace constraints are satisfiable",
    );
    for (const [name, version] of outcome.solution) out(`  ${name} ${version}`);
    return 0;
  }
  if (outcome.reason === "no-solution") {
    err("✗ no valid solution\n");
    err(outcome.explanation);
  } else {
    err(`✗ ${outcome.explanation}`);
  }
  return 1;
}
