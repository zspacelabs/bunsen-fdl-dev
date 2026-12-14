import { describe, expect, test } from "vitest";
import { EXAMPLES, exampleText, FLOWS } from "../src/examples";
import { FLOW_PRESETS } from "../src/logic/flowPresets";
import { checkFlowDocument, columnLines, flowView } from "../src/logic/flows";

const view = (text: string) => flowView(checkFlowDocument(text));

describe("Flows presets", () => {
  test("every preset is an example or an example flow, once, and every example flow is listed", () => {
    const ids = FLOW_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(EXAMPLES.has(id) || FLOWS.has(id), id).toBe(true);
    for (const id of FLOWS.keys()) expect(ids).toContain(id);
  });

  test("every preset reads cleanly and is well formed", () => {
    for (const p of FLOW_PRESETS) {
      const v = view(exampleText(p.id));
      expect([v.document.yamlError, v.document.schema, v.document.read], p.id).toEqual([null, [], []]);
      expect(v.wellFormed, p.id).toBe(true);
    }
  });
});

describe("the fold", () => {
  test("Example 5: each stage's row state, actions and value ids", () => {
    const v = view(exampleText("b5-flow"));
    expect(v.entryIds.map((l) => `${l.path}=${l.id}`)).toEqual([
      "image=entry/image",
      "level=entry/level",
      "note=entry/note",
    ]);
    const [smooth, threshold] = v.stages;
    expect(smooth?.label).toBe("smooth");
    expect(smooth?.actions.reads).toEqual(["image"]);
    expect(smooth?.actions.updates).toEqual(["image ← x"]);
    expect(smooth?.readIds).toEqual(["entry/image"]);
    expect(threshold?.actions.writes).toEqual(["mask ← m"]);
    expect(threshold?.after.map((l) => l.path).sort()).toEqual(["image", "level", "mask", "note"]);
    expect(threshold?.ids.find((l) => l.path === "mask")?.id).toBe("2/mask");
    expect(v.exit?.problems).toEqual([]);
    expect(v.exit?.released).toEqual(["level"]);
    expect(v.exit?.out.map((l) => l.id).sort()).toEqual(["1/image", "2/mask", "entry/note"]);
  });

  test("a refused stage shows its records; later stages aren't reached; there is no exit", () => {
    const v = view(`
accepts: {columns: {a: {type: {sig: f64}}}}
stages:
  - {label: reads_b, select: {v: b}, write: {c: v}}
  - {select: {v: a}, write: {d: v}}
`);
    expect(v.stages.map((s) => s.status)).toEqual(["refused", "not_reached"]);
    expect(v.stages[0]?.records.map((r) => `${r.case}:${r.column}`)).toContain("new:b");
    expect(v.stages[0]?.records[0]?.fix).toBeTruthy();
    expect(v.exit).toBeNull();
    expect(v.wellFormed).toBe(false);
  });

  test("a stage's paths are shown with their marks, as written", () => {
    const v = view(`
accepts: {columns: {a: {occurs: maybe, type: {sig: f64}}, b: {type: {sig: f64}}}}
stages:
  - {select: {v?: a?}, drop: [a?], write: {c?: v?}}
  - {project: {c?: c?, b: b}}
`);
    expect(v.stages[0]?.actions.reads).toEqual(["a?"]);
    expect(v.stages[0]?.actions.drops).toEqual(["a?"]);
    expect(v.stages[1]?.actions.projects).toEqual(["c? ← c?", "b ← b"]);
    expect(v.wellFormed).toBe(true);
    const unmarked = view(`
accepts: {columns: {a: {occurs: maybe, type: {sig: f64}}}}
stages: [{drop: [a]}]
`);
    expect(unmarked.stages[0]?.records.map((r) => `${r.case}:${r.column}`)).toEqual(["unmarked:a"]);
  });

  test("a take stage shows what it reads and what it drops, as select and drop would", () => {
    const v = view(`
accepts: {columns: {a: {occurs: maybe, type: {sig: f64}}, b: {type: {sig: f64}}}}
stages:
  - {select: {w: b}, take: {v?: a?}, write: {c?: v?}}
`);
    expect(v.document.schema).toEqual([]);
    expect(v.stages[0]?.actions.reads).toEqual(["b", "a?"]);
    expect(v.stages[0]?.actions.drops).toEqual(["a?"]);
    expect(v.wellFormed).toBe(true);
  });

  test("an exit that doesn't fit yields, with the misses", () => {
    const v = view(`
accepts: {columns: {a: {type: {sig: f64}}}}
yields: {columns: {a: {type: {sig: f64}}, b: {type: {sig: f64}}}}
`);
    expect(v.exit?.problems.map((p) => p.path)).toEqual(["b"]);
    expect(v.wellFormed).toBe(false);
  });

  test("namespaces are listed with their paths, deeper", () => {
    const v = view(exampleText("b12-flow"));
    const lines = v.entry.map((l) => [l.path, l.depth]);
    expect(lines).toContainEqual(["bundle", 0]);
    expect(lines).toContainEqual(["bundle.image", 1]);
    expect(columnLines({ undeclared: "deny", columns: new Map() })).toEqual([]);
  });

  test("YAML, schema and reader problems", () => {
    expect(view("stages: [").document.yamlError).not.toBeNull();
    const bad = view("stages: [{select: {v: a}, frob: 1}]");
    expect(bad.document.schema.length).toBeGreaterThan(0);
    expect(bad.document.read.map((p) => p.path)).toContain("stages[0].frob");
  });
});
