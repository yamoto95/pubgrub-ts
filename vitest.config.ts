import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const src = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "pubgrub-ts": src("./packages/core/src/index.ts"),
      "pubgrub-ts-semver": src("./packages/semver/src/index.ts"),
      "pubgrub-ts-workspace": src("./packages/workspace/src/index.ts"),
    },
  },
  test: {
    include: ["packages/*/test/**/*.test.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "html", "lcov"],
      include: ["packages/*/src/**/*.ts"],
      // Barrel files and the CLI entrypoint are wiring, not logic under test.
      exclude: ["packages/*/src/index.ts", "packages/workspace/src/cli.ts"],
    },
  },
});
