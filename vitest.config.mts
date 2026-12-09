import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const root = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  test: {
    projects: [
      {
        resolve: {
          // Each @fdl/* package is tested from its source, without a build.
          alias: [{ find: /^@fdl\/([a-z-]+)$/, replacement: resolve(root, "packages/$1/src/index.ts") }],
        },
        test: {
          name: "packages",
          include: ["packages/*/test/**/*.test.ts"],
        },
      },
      // The apps, each by its own Vite config.
      "apps/*/vite.config.ts",
    ],
  },
});
