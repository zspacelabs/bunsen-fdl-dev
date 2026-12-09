import { describe, expect, test } from "vitest";
import { EXAMPLES, FLOWS } from "../src/examples";
import { ROWS_PRESETS } from "../src/logic/rowPresets";
import { checkContract, checkRow } from "../src/logic/rows";
import { sourceText } from "../src/logic/source";

describe("bundled examples", () => {
  test("the annotated examples and the example flows are bundled", () => {
    expect(EXAMPLES.size).toBeGreaterThan(20);
    expect(EXAMPLES.get("c1-row-contract")).toContain("columns:");
    expect([...FLOWS.keys()]).toContain("image-normalize");
  });
});

describe("Rows presets", () => {
  test("every preset is an example, once", () => {
    const ids = ROWS_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(EXAMPLES.has(id), id).toBe(true);
  });

  test("every preset fills the panel it opens, and every part reads cleanly", () => {
    for (const p of ROWS_PRESETS) {
      expect(p[p.tab], p.id).toBeDefined();
      if (p.satisfy) {
        const c = checkContract(sourceText(p.satisfy.contract));
        expect([c.yamlError, c.schema, c.read], p.id).toEqual([null, [], []]);
        const r = checkRow(sourceText(p.satisfy.row));
        expect([r.yamlError, r.read], p.id).toEqual([null, []]);
      }
      if (p.compare) {
        for (const s of [p.compare.a, p.compare.b]) {
          const c = checkContract(sourceText(s));
          expect([c.yamlError, c.schema, c.read], `${p.id}: ${s.example} ${s.key ?? ""}`).toEqual([null, [], []]);
        }
      }
    }
  });
});
