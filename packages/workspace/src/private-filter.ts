import { isPublicNpm, type RegistryConfig } from "./map/npmrc.js";
import type { Fetcher, Packument } from "./registry-provider.js";

/**
 * Wraps `fetcher` so that only names every registry setting maps to registry.npmjs.org are
 * ever passed to it. Any other name is withheld: requesting it reads as "no data", and an edge
 * to it inside a returned packument is dropped, so it never sinks a solve. Workspace names are
 * local: never requested and never dropped or reported. `unchecked()` lists every withheld
 * name, sorted.
 */
export function privateFilter(
  fetcher: Fetcher,
  config: RegistryConfig,
  isWorkspace: (name: string) => boolean,
): { fetcher: Fetcher; unchecked: () => string[] } {
  const withheld = new Set<string>();
  const isWithheld = (name: string): boolean => !isWorkspace(name) && !isPublicNpm(name, config);

  const filtered: Fetcher = async (pkg) => {
    if (isWorkspace(pkg)) return null;
    if (isWithheld(pkg)) {
      withheld.add(pkg);
      return null;
    }
    const packument = await fetcher(pkg);
    if (packument === null) return null;
    const versions: Packument["versions"] = Object.fromEntries(
      Object.entries(packument.versions).map(([version, meta]) => {
        if (meta.dependencies === undefined) return [version, meta];
        const kept = Object.entries(meta.dependencies).filter(([name]) => {
          if (!isWithheld(name)) return true;
          withheld.add(name);
          return false;
        });
        return [version, { ...meta, dependencies: Object.fromEntries(kept) }];
      }),
    );
    return { versions };
  };

  return { fetcher: filtered, unchecked: () => [...withheld].sort() };
}
