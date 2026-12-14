// The book links into the explorer by absolute URL; each link must name a view and one of its examples.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { appendPreset } from "../src/logic/appendPresets";
import { flowPreset } from "../src/logic/flowPresets";
import { parseHash } from "../src/logic/route";
import { rowsPreset } from "../src/logic/rowPresets";
import { templatePreset } from "../src/logic/templatePresets";

const BOOK = fileURLToPath(new URL("../../../fdl-book/src/", import.meta.url));
const EXPLORER = "https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/";

function pages(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? pages(join(dir, e.name)) : e.name.endsWith(".md") ? [join(dir, e.name)] : [],
  );
}

/** Every link into the explorer in the book's sources: the page, and the hash. */
function links(): [string, string][] {
  const re = new RegExp(`\\]\\(${EXPLORER.replace(/[.]/g, "\\.")}([^)]*)\\)`, "g");
  return pages(BOOK).flatMap((p) =>
    [...readFileSync(p, "utf8").matchAll(re)].map((m) => [p, m[1] ?? ""] as [string, string]),
  );
}

describe("the book's links into the explorer", () => {
  test("each names a view, and an example the view preloads", () => {
    const all = links();
    expect(all.length).toBeGreaterThan(10);
    for (const [page, hash] of all) {
      if (hash === "") continue;
      expect(hash, page).toMatch(/^#\/(rows|flows|templates|append)(\?example=[a-z0-9-]+)?$/);
      const r = parseHash(hash);
      if (r.example === null) continue;
      const found = { rows: rowsPreset, flows: flowPreset, templates: templatePreset, append: appendPreset }[r.view](
        r.example,
      );
      expect(found, `${page}: ${hash}`).toBeDefined();
    }
  });
});
