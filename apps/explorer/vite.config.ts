/// <reference types="vitest/config" />
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../..");

export default defineConfig({
  // Relative asset URLs: the built app works from any static path.
  base: "./",
  plugins: [react()],
  resolve: {
    // Each @fdl/* package is read from its source, as the workspace's tests read it.
    alias: [{ find: /^@fdl\/([a-z-]+)$/, replacement: resolve(repo, "packages/$1/src/index.ts") }],
  },
  build: {
    // One bundle: React, CodeMirror, Ajv and the model are most of it, and every view needs them.
    chunkSizeWarningLimit: 1200,
  },
  server: {
    // The examples are bundled from the snippets crate, outside the app.
    fs: { allow: [repo] },
  },
  test: {
    name: "explorer",
    include: ["test/**/*.test.{ts,tsx}"],
  },
});
