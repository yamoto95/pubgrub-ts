import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { registryFetcher, runCli } from "../src/cli-main.js";
import {
  type Fetcher,
  type Packument,
  RegistryUnreachableError,
} from "../src/registry-provider.js";

let homeDir: string;

beforeAll(async () => {
  homeDir = await mkdtemp(path.join(tmpdir(), "pgws-cli-home-"));
});

// Tripwire: no test may reach the network, whatever order the CLI checks things in.
beforeEach(() => {
  vi.stubGlobal("fetch", () => {
    throw new Error("a test tried to use the network");
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function makeFixture(layout: Record<string, string>): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "pgws-cli-"));
  for (const [file, content] of Object.entries(layout)) {
    const full = path.join(root, file);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, content);
  }
  return root;
}

const fetcherFrom =
  (packuments: Record<string, Packument>): Fetcher =>
  async (pkg) =>
    packuments[pkg] ?? null;

const unreachable: Fetcher = async (pkg) => {
  throw new RegistryUnreachableError(pkg, "HTTP 500");
};

const pkgJson = (name: string, version: string, dependencies: Record<string, string> = {}) =>
  JSON.stringify({ name, version, dependencies });

const pnpmRoot = "packages:\n  - 'packages/*'\n";

/** Run the CLI in-process with an empty home and no env; returns exit code and output. */
async function run(
  argv: string[],
  opts: { cwd?: string; fetcher?: Fetcher } = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = "";
  let stderr = "";
  const code = await runCli(
    argv,
    {
      stdout: (s) => {
        stdout += s;
      },
      stderr: (s) => {
        stderr += s;
      },
      cwd: opts.cwd ?? tmpdir(),
      env: {},
      homeDir,
      platform: "linux",
    },
    opts.fetcher,
  );
  return { code, stdout, stderr };
}

const satisfiable = {
  "pnpm-workspace.yaml": pnpmRoot,
  "packages/a/package.json": pkgJson("a", "1.0.0", { ext: "^1.0.0" }),
};
const conflicting = {
  "pnpm-workspace.yaml": pnpmRoot,
  "packages/a/package.json": pkgJson("a", "1.0.0", { ext: "^1.0.0" }),
  "packages/b/package.json": pkgJson("b", "1.0.0", { ext: "^2.0.0" }),
};
const ext = fetcherFrom({ ext: { versions: { "1.0.0": {}, "1.2.0": {}, "2.0.0": {} } } });

const LOCK = `lockfileVersion: '9.0'

importers:

  .:
    dependencies:
      ext:
        specifier: ^1.0.0
        version: 1.0.0

packages:

  ext@1.0.0:
    resolution: {integrity: sha512-aaa}

snapshots:

  ext@1.0.0: {}
`;

describe("runCli: flags and usage", () => {
  test("--help prints usage to stdout and exits 0", async () => {
    for (const flag of ["--help", "-h"]) {
      const r = await run([flag]);
      expect(r.code).toBe(0);
      expect(r.stdout).toContain("check");
      expect(r.stdout).toContain("exit codes");
      expect(r.stderr).toBe("");
    }
  });

  test("--version prints the package version and exits 0", async () => {
    const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")) as {
      version: string;
    };
    for (const flag of ["--version", "-v"]) {
      const r = await run([flag]);
      expect(r.code).toBe(0);
      expect(r.stdout).toMatch(/^\d+\.\d+\.\d+/);
      expect(r.stdout.trim()).toBe(pkg.version);
    }
  });

  test("an unknown flag is a usage error: exit 2, one message, no stack", async () => {
    const r = await run(["check", "--bogus"]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("--bogus");
    expect(r.stderr).toContain("usage:");
    expect(r.stderr).not.toContain("    at ");
  });

  test("no command, an unknown command, or a missing argument exits 2", async () => {
    expect((await run([])).code).toBe(2);
    expect((await run(["frobnicate"])).code).toBe(2);
    expect((await run(["plan"])).code).toBe(2);
    expect((await run(["explain"])).code).toBe(2);
  });

  test("plan with an invalid or missing range exits 2 without a stack", async () => {
    const root = await makeFixture(satisfiable);
    for (const target of ["react@latest", "react", "react@"]) {
      const r = await run(["plan", target, "--cwd", root], { fetcher: ext });
      expect(r.code).toBe(2);
      expect(r.stderr).toContain(target);
      expect(r.stderr).not.toContain("    at ");
    }
  });

  test("a --cwd that does not exist exits 2", async () => {
    const missing = path.join(tmpdir(), "pgws-cli-does-not-exist");
    for (const argv of [["check"], ["explain", "ext"], ["map", "--offline"]]) {
      const r = await run([...argv, "--cwd", missing], { fetcher: ext });
      expect(r.code).toBe(2);
      expect(r.stderr).toContain(`no such directory: ${missing}`);
      expect(r.stderr).not.toContain("    at ");
    }
  });

  test("--cwd is resolved against the given working directory", async () => {
    const root = await makeFixture(satisfiable);
    const r = await run(["check", "--cwd", path.basename(root)], {
      cwd: path.dirname(root),
      fetcher: ext,
    });
    expect(r.code).toBe(0);
  });

  test("a workspace pattern discovery does not support exits 2", async () => {
    const root = await makeFixture({ "pnpm-workspace.yaml": "packages:\n  - 'pkg-{a,b}'\n" });
    const r = await run(["check", "--cwd", root], { fetcher: ext });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("unsupported workspace pattern");
    expect(r.stderr).not.toContain("    at ");
  });
});

describe("runCli: check / plan / explain exit codes", () => {
  test("a satisfiable workspace exits 0 and prints the solution", async () => {
    const root = await makeFixture(satisfiable);
    const r = await run(["check", "--cwd", root], { fetcher: ext });
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("✓ workspace constraints are satisfiable");
    expect(r.stdout).toContain("ext 1.2.0");
    expect(r.stderr).toBe("");
  });

  test("a conflicting workspace exits 1 with the explanation", async () => {
    const root = await makeFixture(conflicting);
    const r = await run(["check", "--cwd", root], { fetcher: ext });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("ext");
  });

  test("a conflict is printed under 'no valid solution'", async () => {
    const root = await makeFixture(conflicting);
    const r = await run(["check", "--cwd", root], { fetcher: ext });
    expect(r.stderr).toContain("✗ no valid solution");
  });

  test("no workspace packages exits 1, not under 'no valid solution'", async () => {
    const root = await makeFixture({ "pnpm-workspace.yaml": pnpmRoot });
    for (const argv of [["check"], ["plan", "ext@^1.0.0"]]) {
      const r = await run([...argv, "--cwd", root], { fetcher: ext });
      expect(r.code).toBe(1);
      expect(r.stderr).toContain("✗ no workspace packages found");
      expect(r.stderr).not.toContain("no valid solution");
    }
  });

  test("a workspace: dependency on an outside package exits 1, not under 'no valid solution'", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": pnpmRoot,
      "packages/a/package.json": pkgJson("a", "1.0.0", { b: "workspace:*" }),
    });
    const r = await run(["check", "--cwd", root], { fetcher: ext });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("✗ a depends on b (workspace:*)");
    expect(r.stderr).not.toContain("no valid solution");
  });

  test("an unreachable registry exits 3 and never reads as 'no version of'", async () => {
    const root = await makeFixture(satisfiable);
    for (const argv of [["check"], ["plan", "ext@^1.0.0"], ["explain", "ext"]]) {
      const r = await run([...argv, "--cwd", root], { fetcher: unreachable });
      expect(r.code).toBe(3);
      expect(r.stderr).toContain("could not reach registry.npmjs.org (ext): HTTP 500");
      expect(r.stderr).not.toContain("no version of");
      expect(r.stderr).not.toContain("    at ");
    }
  });

  test("an unexpected error exits 1 with its message and no stack", async () => {
    const root = await makeFixture(satisfiable);
    const broken: Fetcher = async () => {
      throw new Error("something odd");
    };
    const r = await run(["check", "--cwd", root], { fetcher: broken });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("something odd");
    expect(r.stderr).not.toContain("    at ");
  });

  test("--json carries unchecked names; text mode prints them to stderr", async () => {
    const root = await makeFixture({
      ".npmrc": "@corp:registry=https://npm.corp.example/\n",
      "pnpm-workspace.yaml": pnpmRoot,
      "packages/a/package.json": pkgJson("a", "1.0.0", { ext: "^1.0.0", "@corp/x": "^1.0.0" }),
    });
    const json = await run(["check", "--json", "--cwd", root], { fetcher: ext });
    expect(json.code).toBe(0);
    expect(JSON.parse(json.stdout)).toMatchObject({ ok: true, unchecked: ["@corp/x"] });
    const text = await run(["check", "--cwd", root], { fetcher: ext });
    expect(text.code).toBe(0);
    expect(text.stderr).toContain("not checked (not on registry.npmjs.org): @corp/x");
    expect(text.stderr).not.toContain("default registry");
    expect(text.stdout).toContain("✓ satisfiable for the checked dependencies; 1 not checked");
    expect(text.stdout).not.toContain("workspace constraints are satisfiable");
  });

  test("a non-npmjs default registry is named once, and the success line says what was not checked", async () => {
    const registry = "https://artifactory.corp.example/api/npm/npm/";
    const root = await makeFixture({
      ".npmrc": `registry=${registry}\n`,
      "pnpm-workspace.yaml": pnpmRoot,
      "packages/a/package.json": pkgJson("a", "1.0.0", {
        react: "^18.0.0",
        "does-not-exist-anywhere": "^99.0.0",
      }),
    });
    for (const argv of [["check"], ["plan", "react@^19.0.0"], ["explain", "react"]]) {
      const r = await run([...argv, "--cwd", root], { fetcher: ext });
      expect(r.code).toBe(0);
      expect(r.stderr.split(registry).length - 1).toBe(1);
      expect(r.stderr).toContain(`the default registry is ${registry}, not registry.npmjs.org`);
      expect(r.stderr).toContain(
        "not checked (not on registry.npmjs.org): does-not-exist-anywhere, react",
      );
      expect(r.stdout).not.toContain("workspace constraints are satisfiable");
    }
    const r = await run(["check", "--cwd", root], { fetcher: ext });
    expect(r.stdout).toContain("✓ satisfiable for the checked dependencies; 2 not checked");
  });

  test("specs that are not semver ranges are reported as skipped, in text and --json", async () => {
    const root = await makeFixture({
      "pnpm-workspace.yaml": pnpmRoot,
      "packages/a/package.json": pkgJson("a", "1.0.0", {
        ext: "^1.0.0",
        react: "catalog:",
        alias: "npm:ext@^1.0.0",
      }),
    });
    const text = await run(["check", "--cwd", root], { fetcher: ext });
    expect(text.code).toBe(0);
    expect(text.stderr).toContain(
      "not checked (unsupported spec): alias (npm:ext@^1.0.0), react (catalog:)",
    );
    expect(text.stdout).toContain("✓ satisfiable for the checked dependencies; 2 not checked");
    const json = await run(["check", "--json", "--cwd", root], { fetcher: ext });
    expect(JSON.parse(json.stdout)).toMatchObject({
      ok: true,
      unchecked: [],
      skipped: ["alias (npm:ext@^1.0.0)", "react (catalog:)"],
    });
    const explained = await run(["explain", "ext", "--cwd", root], { fetcher: ext });
    expect(explained.stderr).toContain("not checked (unsupported spec): alias");
  });

  test("a comment after a quoted pattern does not stop a workspace with registries", async () => {
    const root = await makeFixture({
      ...satisfiable,
      "pnpm-workspace.yaml":
        'packages:\n  - "packages/*" # all packages\nregistries:\n  "@corp": https://npm.corp.example/\n',
    });
    const r = await run(["check", "--cwd", root], { fetcher: ext });
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("ext 1.2.0");
  });

  test("plan prints where it replaced the declared range, and --json carries it", async () => {
    const root = await makeFixture(conflicting);
    const text = await run(["plan", "ext@^2.0.0", "--cwd", root], { fetcher: ext });
    expect(text.code).toBe(0);
    expect(text.stderr).toContain("replaced the declared range in: a, b");
    const json = await run(["plan", "ext@^2.0.0", "--json", "--cwd", root], { fetcher: ext });
    expect(json.code).toBe(0);
    expect(JSON.parse(json.stdout)).toMatchObject({
      ok: true,
      solution: { ext: "2.0.0" },
      unchecked: [],
      overridden: ["a", "b"],
    });
  });

  test("registry settings that cannot be understood exit 2 with a hint that fits the command", async () => {
    const root = await makeFixture({
      ...satisfiable,
      "pnpm-workspace.yaml": `${pnpmRoot}registries: 5\n`,
    });
    const r = await run(["check", "--cwd", root], { fetcher: ext });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("Registry settings could not be understood");
    expect(r.stderr).toContain("fix the file named above");
    expect(r.stderr).not.toContain("--offline");
    expect(r.stderr).not.toContain("    at ");
  });
});

describe("runCli: map", () => {
  test("map --offline needs no fetcher, writes the file and exits 0", async () => {
    vi.stubGlobal("fetch", () => {
      throw new Error("network used");
    });
    const root = await makeFixture({ "pnpm-lock.yaml": LOCK, "package.json": "{}" });
    const r = await run(["map", "--offline", "--cwd", root]);
    expect(r.code).toBe(0);
    const file = path.join(root, "dependency-map.html");
    expect(r.stdout).toContain(file);
    expect(await readFile(file, "utf8")).toContain("<!DOCTYPE html>");
  });

  test("an unreachable registry becomes a per-dependency note; map still exits 0", async () => {
    const root = await makeFixture({
      "pnpm-lock.yaml": LOCK,
      "package.json": JSON.stringify({ dependencies: { ext: "^1.0.0" } }),
    });
    const r = await run(["map", "--json", "--cwd", root], { fetcher: unreachable });
    expect(r.code).toBe(0);
    const model = JSON.parse(r.stdout) as { explanations: { name: string; text?: string }[] };
    expect(model.explanations).toEqual([
      expect.objectContaining({
        name: "ext",
        status: "unexplainable",
        text: "The registry could not be reached for ext: HTTP 500",
      }),
    ]);
  });

  test("map with registry settings it cannot understand exits 2 and suggests --offline", async () => {
    const root = await makeFixture({
      "pnpm-lock.yaml": LOCK,
      "package.json": "{}",
      "pnpm-workspace.yaml": "registries: 5\n",
    });
    const r = await run(["map", "--cwd", root], { fetcher: ext });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("map --offline");
  });

  test("--offline with --icons is a usage error", async () => {
    const root = await makeFixture({ "pnpm-lock.yaml": LOCK, "package.json": "{}" });
    expect((await run(["map", "--offline", "--icons", "--cwd", root])).code).toBe(2);
  });

  test("a missing lockfile exits 1", async () => {
    const root = await makeFixture({ "package.json": "{}" });
    const r = await run(["map", "--offline", "--cwd", root]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("pnpm-lock.yaml not found");
  });
});

describe("registryFetcher", () => {
  const respond = (status: number, body: unknown = {}) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status }));

  test("asks registry.npmjs.org for the abbreviated packument, with a timeout", async () => {
    const fetch = respond(200, { versions: { "1.0.0": {} } });
    vi.stubGlobal("fetch", fetch);
    expect(await registryFetcher("@scope/pkg")).toEqual({ versions: { "1.0.0": {} } });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://registry.npmjs.org/@scope%2Fpkg");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  test("404 means the package does not exist: null", async () => {
    vi.stubGlobal("fetch", respond(404));
    expect(await registryFetcher("nope")).toBe(null);
  });

  test("any other non-2xx status throws RegistryUnreachableError", async () => {
    for (const status of [500, 429, 403]) {
      vi.stubGlobal("fetch", respond(status));
      const err = await registryFetcher("react").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(RegistryUnreachableError);
      expect((err as Error).message).toBe(
        `could not reach registry.npmjs.org (react): HTTP ${status}`,
      );
    }
  });

  test("a rejected fetch (network error or timeout) throws RegistryUnreachableError", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } });
    });
    await expect(registryFetcher("react")).rejects.toThrow(
      "could not reach registry.npmjs.org (react): fetch failed (ENOTFOUND)",
    );
    vi.stubGlobal("fetch", async () => {
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    });
    await expect(registryFetcher("react")).rejects.toThrow(RegistryUnreachableError);
  });

  test("a timeout while reading the body reads as a plain timeout", async () => {
    vi.stubGlobal("fetch", async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
      },
    }));
    await expect(registryFetcher("react")).rejects.toThrow(
      /^could not reach registry\.npmjs\.org \(react\): no answer within 30s$/,
    );
  });

  test("a 2xx response that is not JSON throws RegistryUnreachableError", async () => {
    vi.stubGlobal("fetch", async () => new Response("<html>proxy</html>", { status: 200 }));
    await expect(registryFetcher("react")).rejects.toThrow(RegistryUnreachableError);
  });
});
