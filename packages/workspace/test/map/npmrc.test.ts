import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { isPublicNpm, parseNpmrc, readRegistryConfig } from "../../src/map/npmrc.js";

const NPMJS = "https://registry.npmjs.org/";

async function tmp(npmrc?: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "pgws-npmrc-"));
  if (npmrc !== undefined) await writeFile(path.join(dir, ".npmrc"), npmrc);
  return dir;
}

describe("parseNpmrc", () => {
  test("reads only registry keys and ignores auth lines", () => {
    const r = parseNpmrc(
      "//npm.acme.dev/:_authToken=SECRET\n@acme:registry=https://npm.acme.dev\nregistry=https://registry.npmjs.org\n",
    );
    expect(r.defaultRegistry).toBe(NPMJS);
    expect(r.scopes?.get("@acme")).toBe("https://npm.acme.dev/");
    expect(JSON.stringify([...(r.scopes ?? [])])).not.toContain("SECRET");
  });

  test("handles whitespace, quotes, comments and CRLF", () => {
    const r = parseNpmrc(
      "# registry=https://bad.example/\n; @x:registry=https://bad.example/\r\nregistry = \"https://mirror.corp\"\r\n@acme:registry = 'https://npm.acme.dev/'\n",
    );
    expect(r.defaultRegistry).toBe("https://mirror.corp/");
    expect(r.scopes?.get("@acme")).toBe("https://npm.acme.dev/");
    expect(r.scopes?.size).toBe(1);
  });

  test("quoted keys are unquoted, as npm's ini parser does", () => {
    const r = parseNpmrc(
      "\"@corp:registry\"=\"https://npm.corp.example/\"\n'registry' = 'https://mirror.corp'\n",
    );
    expect(r.scopes?.get("@corp")).toBe("https://npm.corp.example/");
    expect(r.defaultRegistry).toBe("https://mirror.corp/");
  });

  test("a quoted scope key in a project .npmrc withholds that scope", async () => {
    const project = await tmp('"@corp:registry"="https://npm.corp.example/"\n');
    const cfg = await readRegistryConfig(project, await tmp(), {}, "linux");
    expect(isPublicNpm("@corp/x", cfg)).toBe(false);
    expect(isPublicNpm("react", cfg)).toBe(true);
  });
});

describe("readRegistryConfig", () => {
  test("project .npmrc overrides home .npmrc", async () => {
    const home = await tmp("@acme:registry=https://a.example/\nregistry=https://home.example/\n");
    const project = await tmp("@acme:registry=https://b.example/\n");
    const cfg = await readRegistryConfig(project, home, {});
    expect(cfg.scopes.get("@acme")).toBe("https://b.example/");
    expect(cfg.defaultRegistry).toBe("https://home.example/");
  });

  test("rejects when .npmrc exists but cannot be read (fail closed)", async () => {
    const project = await tmp();
    await mkdir(path.join(project, ".npmrc"));
    await expect(readRegistryConfig(project, await tmp(), {})).rejects.toThrow();
  });

  test("env registry overrides both files", async () => {
    const home = await tmp("registry=https://home.example/\n");
    const project = await tmp("registry=https://proj.example/\n");
    const cfg = await readRegistryConfig(project, home, {
      npm_config_registry: "https://env.example",
    });
    expect(cfg.defaultRegistry).toBe("https://env.example/");
  });

  test("env scope key in upper case is honored", async () => {
    const project = await tmp("@acme:registry=https://b.example/\n");
    const cfg = await readRegistryConfig(project, await tmp(), {
      "NPM_CONFIG_@ACME:REGISTRY": "https://env.example",
    });
    expect(cfg.scopes.get("@acme")).toBe("https://env.example/");
  });

  test("npm_config_userconfig replaces home .npmrc", async () => {
    const home = await tmp("registry=https://home.example/\n");
    const other = await tmp("registry=https://other.example/\n");
    const cfg = await readRegistryConfig(await tmp(), home, {
      npm_config_userconfig: path.join(other, ".npmrc"),
    });
    expect(cfg.defaultRegistry).toBe("https://other.example/");
  });

  test("upper-case NPM_CONFIG_USERCONFIG is honored", async () => {
    const home = await tmp("registry=https://home.example/\n");
    const other = await tmp("@acme:registry=https://npm.acme.dev/\n");
    const cfg = await readRegistryConfig(await tmp(), home, {
      NPM_CONFIG_USERCONFIG: path.join(other, ".npmrc"),
    });
    expect(cfg.scopes.get("@acme")).toBe("https://npm.acme.dev/");
    expect(cfg.defaultRegistry).toBe("https://registry.npmjs.org/");
  });

  test("pnpm global rc: XDG_CONFIG_HOME, else ~/Library/Preferences on macOS, else ~/.config", async () => {
    const home = await tmp();
    await mkdir(path.join(home, "Library/Preferences/pnpm"), { recursive: true });
    await writeFile(
      path.join(home, "Library/Preferences/pnpm/rc"),
      "@mac:registry=https://mac.example/\n",
    );
    await mkdir(path.join(home, ".config/pnpm"), { recursive: true });
    await writeFile(path.join(home, ".config/pnpm/rc"), "@linux:registry=https://linux.example/\n");
    const xdg = await tmp();
    await mkdir(path.join(xdg, "pnpm"));
    await writeFile(path.join(xdg, "pnpm/rc"), "@xdg:registry=https://xdg.example/\n");
    const project = await tmp();

    const mac = await readRegistryConfig(project, home, {}, "darwin");
    expect([...mac.scopes.keys()]).toEqual(["@mac"]);
    const linux = await readRegistryConfig(project, home, {}, "linux");
    expect([...linux.scopes.keys()]).toEqual(["@linux"]);
    const withXdg = await readRegistryConfig(project, home, { XDG_CONFIG_HOME: xdg }, "darwin");
    expect([...withXdg.scopes.keys()]).toEqual(["@xdg"]);
  });

  test("pnpm global rc on Windows: %LOCALAPPDATA%\\pnpm\\config\\rc, else ~/.config", async () => {
    const home = await tmp();
    await mkdir(path.join(home, ".config/pnpm"), { recursive: true });
    await writeFile(path.join(home, ".config/pnpm/rc"), "@fallback:registry=https://fb.example/\n");
    const localAppData = await tmp();
    await mkdir(path.join(localAppData, "pnpm/config"), { recursive: true });
    await writeFile(
      path.join(localAppData, "pnpm/config/rc"),
      "@win:registry=https://win.example/\n",
    );
    const project = await tmp();

    const win = await readRegistryConfig(project, home, { LOCALAPPDATA: localAppData }, "win32");
    expect([...win.scopes.keys()]).toEqual(["@win"]);
    expect(isPublicNpm("@win/secret", win)).toBe(false);
    const noLocal = await readRegistryConfig(project, home, {}, "win32");
    expect([...noLocal.scopes.keys()]).toEqual(["@fallback"]);
  });

  test("npm globalconfig: npm_config_globalconfig, else <prefix>/etc/npmrc when a prefix is set", async () => {
    const prefix = await tmp();
    await mkdir(path.join(prefix, "etc"));
    await writeFile(path.join(prefix, "etc/npmrc"), "registry=https://prefix.example/\n");
    const named = await tmp("registry=https://named.example/\n");
    const project = await tmp();
    const home = await tmp();

    const viaNpmPrefix = await readRegistryConfig(project, home, { npm_config_prefix: prefix });
    expect(viaNpmPrefix.defaultRegistry).toBe("https://prefix.example/");
    const viaPrefix = await readRegistryConfig(project, home, { PREFIX: prefix });
    expect(viaPrefix.defaultRegistry).toBe("https://prefix.example/");
    const viaGlobalconfig = await readRegistryConfig(project, home, {
      npm_config_globalconfig: path.join(named, ".npmrc"),
      PREFIX: prefix,
    });
    expect(viaGlobalconfig.defaultRegistry).toBe("https://named.example/");
    const none = await readRegistryConfig(project, home, {});
    expect(none.defaultRegistry).toBe(NPMJS);
  });

  test("precedence: npm globalconfig < pnpm global rc < user < project < env", async () => {
    const key = (s: string) => `@${s}:registry=https://${s}.example/\n`;
    const all = ["g", "p", "u", "j", "e"].map(key).join("");
    const globalDir = await tmp(`registry=https://global.example/\n${all}`);
    const home = await tmp(`${key("u")}${key("j")}${key("e")}`.replaceAll("example", "user"));
    await mkdir(path.join(home, ".config/pnpm"), { recursive: true });
    await writeFile(
      path.join(home, ".config/pnpm/rc"),
      `${key("p")}${key("u")}${key("j")}${key("e")}`.replaceAll("example", "pnpm"),
    );
    const project = await tmp(`${key("j")}${key("e")}`.replaceAll("example", "project"));
    const cfg = await readRegistryConfig(
      project,
      home,
      {
        npm_config_globalconfig: path.join(globalDir, ".npmrc"),
        "npm_config_@e:registry": "https://e.env/",
      },
      "linux",
    );
    expect(cfg.defaultRegistry).toBe("https://global.example/");
    expect(cfg.scopes.get("@g")).toBe("https://g.example/");
    expect(cfg.scopes.get("@p")).toBe("https://p.pnpm/");
    expect(cfg.scopes.get("@u")).toBe("https://u.user/");
    expect(cfg.scopes.get("@j")).toBe("https://j.project/");
    expect(cfg.scopes.get("@e")).toBe("https://e.env/");
  });

  test("an unreadable global config file fails closed", async () => {
    const home = await tmp();
    await mkdir(path.join(home, ".config/pnpm/rc"), { recursive: true });
    await expect(readRegistryConfig(await tmp(), home, {}, "linux")).rejects.toThrow();
    const prefix = await tmp();
    await mkdir(path.join(prefix, "etc/npmrc"), { recursive: true });
    await expect(
      readRegistryConfig(await tmp(), await tmp(), { PREFIX: prefix }),
    ).rejects.toThrow();
  });

  test("defaults when neither file exists", async () => {
    const cfg = await readRegistryConfig(await tmp(), await tmp(), {});
    expect(cfg.defaultRegistry).toBe(NPMJS);
    expect(cfg.scopes.size).toBe(0);
  });
});

describe("readRegistryConfig: pnpm 10 / 11 locations", () => {
  async function home(files: Record<string, string>): Promise<string> {
    const dir = await tmp();
    for (const [file, text] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
      await writeFile(path.join(dir, file), text);
    }
    return dir;
  }

  test("a scope set only under registries in pnpm-workspace.yaml is private", async () => {
    const project = await tmp();
    await writeFile(
      path.join(project, "pnpm-workspace.yaml"),
      "packages:\n  - packages/*\nregistries:\n  '@corp': https://npm.corp.example/\n",
    );
    const cfg = await readRegistryConfig(project, await tmp(), {}, "linux");
    expect(isPublicNpm("@corp/x", cfg)).toBe(false);
    expect(isPublicNpm("react", cfg)).toBe(true);
  });

  test("registries.default and registry in pnpm-workspace.yaml make unscoped names private", async () => {
    for (const yaml of [
      "registries:\n  default: https://mirror.corp/\n",
      "registry: https://mirror.corp/\n",
    ]) {
      const project = await tmp();
      await writeFile(path.join(project, "pnpm-workspace.yaml"), yaml);
      const cfg = await readRegistryConfig(project, await tmp(), {}, "linux");
      expect(isPublicNpm("react", cfg)).toBe(false);
    }
  });

  test("a scope set only in pnpm_config_@scope:registry is private (any case)", async () => {
    const lower = await readRegistryConfig(await tmp(), await tmp(), {
      "pnpm_config_@corp:registry": "https://npm.corp.example/",
    });
    expect(isPublicNpm("@corp/x", lower)).toBe(false);
    const upper = await readRegistryConfig(await tmp(), await tmp(), {
      PNPM_CONFIG_REGISTRY: "https://mirror.corp/",
    });
    expect(isPublicNpm("react", upper)).toBe(false);
  });

  test("a scope set only in <pnpm configDir>/auth.ini is private", async () => {
    const h = await home({ ".config/pnpm/auth.ini": "@corp:registry=https://npm.corp.example/\n" });
    const cfg = await readRegistryConfig(await tmp(), h, {}, "linux");
    expect(isPublicNpm("@corp/x", cfg)).toBe(false);
    const mac = await home({
      "Library/Preferences/pnpm/auth.ini": "@corp:registry=https://npm.corp.example/\n",
    });
    expect(isPublicNpm("@corp/x", await readRegistryConfig(await tmp(), mac, {}, "darwin"))).toBe(
      false,
    );
  });

  test("<pnpm configDir>/config.yaml registry keys are read", async () => {
    const h = await home({ ".config/pnpm/config.yaml": "registry: https://mirror.corp/\n" });
    const cfg = await readRegistryConfig(await tmp(), h, {}, "linux");
    expect(isPublicNpm("react", cfg)).toBe(false);
  });

  test("the user config named by pnpm_config_npmrc_auth_file or config.yaml npmrcAuthFile is read", async () => {
    const other = await tmp("@corp:registry=https://npm.corp.example/\n");
    const viaEnv = await readRegistryConfig(await tmp(), await tmp(), {
      pnpm_config_npmrc_auth_file: path.join(other, ".npmrc"),
    });
    expect(isPublicNpm("@corp/x", viaEnv)).toBe(false);
    const h = await home({
      ".config/pnpm/config.yaml": `npmrcAuthFile: ${JSON.stringify(path.join(other, ".npmrc"))}\n`,
    });
    const viaYaml = await readRegistryConfig(await tmp(), h, {}, "linux");
    expect(isPublicNpm("@corp/x", viaYaml)).toBe(false);
  });

  test("R1: a later source mapping a private scope back to npmjs does not make it public", async () => {
    const project = await tmp(
      "@corp:registry=https://npm.corp.example/\nregistry=https://m.corp/\n",
    );
    const cfg = await readRegistryConfig(project, await tmp(), {
      "npm_config_@corp:registry": NPMJS,
      "pnpm_config_@corp:registry": NPMJS,
      pnpm_config_registry: NPMJS,
    });
    expect(isPublicNpm("@corp/x", cfg)).toBe(false);
    expect(isPublicNpm("react", cfg)).toBe(false);
    expect(cfg.scopes.get("@corp")).toBe("https://npm.corp.example/");
  });

  test("R1: precedence still picks which private URL is kept", async () => {
    const project = await tmp("@corp:registry=https://a.example/\n");
    const cfg = await readRegistryConfig(project, await tmp(), {
      "pnpm_config_@corp:registry": "https://b.example/",
    });
    expect(cfg.scopes.get("@corp")).toBe("https://b.example/");
  });

  test("a registries key whose shape is not understood fails closed", async () => {
    for (const yaml of [
      "registries: 5\n",
      "registries:\n  - https://x.example/\n",
      "registries:\n  corp: https://x.example/\n",
      "registry:\n  url: https://x.example/\n",
    ]) {
      const project = await tmp();
      await writeFile(path.join(project, "pnpm-workspace.yaml"), yaml);
      await expect(readRegistryConfig(project, await tmp(), {}, "linux")).rejects.toThrow(
        /pnpm-workspace\.yaml.*nothing is sent/s,
      );
    }
  });

  test("a YAML file with registry settings that cannot be parsed fails closed", async () => {
    const h = await home({ ".config/pnpm/config.yaml": "registry: [a, [b]]\n" });
    await expect(readRegistryConfig(await tmp(), h, {}, "linux")).rejects.toThrow(
      /config\.yaml.*nothing is sent/s,
    );
  });

  test("a pnpm-workspace.yaml without registry settings is not parsed", async () => {
    const project = await tmp();
    await writeFile(
      path.join(project, "pnpm-workspace.yaml"),
      "packages:\n  - packages/*\npackageExtensions:\n  - a: b\n",
    );
    const cfg = await readRegistryConfig(project, await tmp(), {}, "linux");
    expect(cfg.defaultRegistry).toBe(NPMJS);
  });
});

describe("isPublicNpm", () => {
  const cfg = { defaultRegistry: NPMJS, scopes: new Map([["@acme", "https://npm.acme.dev/"]]) };
  test("resolves by scope then default", () => {
    expect(isPublicNpm("react", cfg)).toBe(true);
    expect(isPublicNpm("@acme/ui", cfg)).toBe(false);
    expect(isPublicNpm("@other/x", cfg)).toBe(true);
    expect(
      isPublicNpm("react", { defaultRegistry: "https://mirror.corp/", scopes: new Map() }),
    ).toBe(false);
  });
  test("env-expanded values are treated as private", () => {
    const r = parseNpmrc(`registry=\${REG}\n`);
    expect(
      isPublicNpm("react", { defaultRegistry: r.defaultRegistry ?? NPMJS, scopes: new Map() }),
    ).toBe(false);
  });
});
