// Every example flow in the snippets crate's flows/: it reads, every stage
// applies at the row state before it, and the exit fits `yields` (`F wf`); and
// it round-trips through its canonical document. Every flow of the examples
// reads the same with its select-and-drop pairs written as take, or back.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { checkFlow, exitFits, type Flow, flowDoc, fold, type ReadError, readFlow } from "@fdl/model";
import { parseYaml, stringifyYaml } from "@fdl/yaml";
import { expect, test } from "vitest";
import { type Doc, errorPaths, flow, flowFile, flowFiles, SNIPPETS, y } from "./support.js";

/** Reads a flow, keeping its errors. */
function readFlowDoc(x: unknown): { F: Flow | null; errs: ReadError[] } {
  const errs: ReadError[] = [];
  const F = readFlow(x, "", errs);
  return { F, errs };
}

/** Every refusal of a fold, `stage:case:column`. */
function refusals(F: Flow): string[] {
  const { refused } = fold(F.stages, F.accepts);
  return refused ? refused.records.map((r) => `${refused.stage}:${r.case}:${r.column}`) : [];
}

const files = flowFiles();

test("there are example flows", () => {
  expect(files.length).toBeGreaterThan(0);
});

test.each(files)("example flow %s is well formed", (file) => {
  const F = flow(flowFile(file));
  const c = checkFlow(F);
  expect(c.refused).toBeNull();
  expect(c.states).toHaveLength(F.stages.length + 1);
  expect(c.exit).toEqual([]);
  expect(c.wellFormed).toBe(true);
});

test.each(files)("example flow %s round-trips: doc_to_ir(ir_to_doc(x)) = x", (file) => {
  const F = flow(flowFile(file));
  const back = readFlowDoc(parseYaml(stringifyYaml(flowDoc(F))));
  expect(back.errs).toEqual([]);
  expect(back.F).toStrictEqual(F);
});

test("an illegal flow round-trips too, and its canonical form omits defaults", () => {
  const F = flow(`
accepts: {columns: {a: {type: {sig: unit}}}}
stages:
  - drop: [a]
    op: {}
  - label: read the dropped a
    select: {x: a}
    op: {accepts: {columns: {x: {type: {sig: unit}}}}, process: p, config: {k: 1}}
  - project: {a: a}
`);
  expect(refusals(F)).not.toEqual([]);
  const doc = flowDoc(F);
  expect(Object.keys(doc)).toEqual(["accepts", "stages"]);
  expect((doc.stages as unknown[])[0]).toEqual({ drop: ["a"], op: {} });
  expect(flow(parseYaml(stringifyYaml(doc)))).toStrictEqual(F);
});

test("the flow check refuses a flow whose exit misses `yields`, or whose stage is refused", () => {
  const wrongOut = flow(`
accepts: {columns: {a: {type: {sig: unit}}}}
yields: {columns: {b: {type: {sig: unit}}}}
`);
  const r1 = fold(wrongOut.stages, wrongOut.accepts);
  expect(r1.refused).toBeNull();
  expect(exitFits(r1.states[r1.states.length - 1] ?? wrongOut.accepts, wrongOut.yields).map((w) => w.path)).toEqual([
    "b",
  ]);
  expect(checkFlow(wrongOut).wellFormed).toBe(false);

  const refused = flow(`
accepts: {columns: {a: {type: {sig: unit}}}}
stages:
  - write: {a: x}
    op: {yields: {columns: {x: {type: {sig: unit}}}}}
`);
  expect(refusals(refused)).toEqual(["1:write_declared:a"]);
  expect(checkFlow(refused).wellFormed).toBe(false);
});

test("labels, descriptions and op processes are read, and no rule reads them", () => {
  const F = flow(`
label: Scale by two
description: |
  Doubles **x**.

  Two paragraphs.
accepts:  {columns: {x: {type: {sig: unit}}}}
yields: {columns: {x: {type: {sig: unit}}}}
stages:
  - label: double x
    select: {v: x}
    update: {x: v}
    op:
      process: scale
      config: {by: 2}
      accepts:  {columns: {v: {type: {sig: unit}}}}
      yields: {columns: {v: {type: {sig: unit}}}}
  - label: rename back
    project: {x: x}
`);
  expect(F.label).toBe("Scale by two");
  expect(F.description).toMatch(/\n\nTwo paragraphs\.\n$/);
  expect(F.stages.map((t) => t.label)).toEqual(["double x", "rename back"]);
  const [s0, s1] = F.stages;
  expect(s0?.form === "open" && s0.op?.process).toBe("scale");
  expect(s0?.form === "open" && s0.op?.config).toEqual({ by: 2 });
  expect(s1?.form).toBe("project");
  expect(checkFlow(F).wellFormed).toBe(true);

  // An unbound op folds the same: the process is not part of the contract.
  const unbound = flow(`
accepts:  {columns: {x: {type: {sig: unit}}}}
yields: {columns: {x: {type: {sig: unit}}}}
stages:
  - {select: {v: x}, update: {x: v}, op: {accepts: {columns: {v: {type: {sig: unit}}}}, yields: {columns: {v: {type: {sig: unit}}}}}}
`);
  expect(refusals(unbound)).toEqual([]);
});

test("bad labels, descriptions and op processes are refused on load", () => {
  const paths = errorPaths(
    readFlow,
    `
label: "two\\nlines"
description: [not, text]
stages:
  - label: ""
    op: {proc: scale, params: {}}
  - op: {process: "", config: {}}
  - op: {config: {by: 2}}
  - project: {}
    bind: {process: scale}
`,
  );
  expect(paths.sort()).toEqual([
    "description",
    "label",
    "stages[0].label",
    "stages[0].op.params",
    "stages[0].op.proc",
    "stages[1].op.process",
    "stages[2].op.config",
    "stages[3].bind",
  ]);
});

test("a config is a ConfigValue: a ValueNode map", () => {
  const doc = y(`
accepts: {columns: {x: {type: {sig: unit, checks: [{check: finite, config: [1, 2]}]}}}}
stages:
  - op: {process: scale, config: 2}
  - op: {process: scale, config: {at: 2026-12-07}}
  - op: {process: scale, config: {k: [1, {n: null}]}}
  - op: {process: scale, config: {lo: -.inf, hi: .inf, fill: .nan}}
`);
  // YAML 1.2's core schema has no dates: 2026-12-07 is a string. A value
  // outside the data model (here a Date) can still reach a reader from code.
  expect(doc.stages[1].op.config.at).toBe("2026-12-07");
  doc.stages[1].op.config.at = new Date("2026-12-07");
  expect(errorPaths(readFlow, doc).sort()).toEqual([
    "accepts.columns.x.type.checks[0].config",
    "stages[0].op.config",
    "stages[1].op.config",
  ]);
});

test("the implicit final select: extra columns are released, the rest must fit", () => {
  const F = flow(`
accepts: {columns: {x: {type: {sig: unit}}, seed: {type: {sig: unit}}, opt: {occurs: maybe, type: {sig: unit}}}}
yields:  {columns: {x: {occurs: maybe, type: {sig: unit}}, opt: {occurs: maybe, type: {sig: unit}}, gone: {occurs: maybe, type: {sig: unit}}}}
`);
  // seed is released; x Always fits Maybe; opt matches; gone is Maybe and absent.
  expect(exitFits(F.accepts, F.yields)).toEqual([]);
  const needs = flow(`
accepts: {columns: {x: {occurs: maybe, type: {sig: unit}}}}
yields:  {columns: {x: {type: {sig: unit}}, y: {type: {sig: f64}}}}
`);
  expect(
    exitFits(needs.accepts, needs.yields)
      .map((w) => w.path)
      .sort(),
  ).toEqual(["x", "y"]);
});

// `take: {k: v}` is shorthand for `select: {k: v}, drop: [v]`. Over every
// example flow, writing each stage's select-and-drop pairs as take, or each
// take as select and drop, reads to the same flow.

/** A stage with each select entry whose path it also drops, marks and all, moved into take. */
function withTake(stage: Doc): Doc {
  if (!isPlain(stage) || !isPlain(stage.select) || !Array.isArray(stage.drop)) return stage;
  const dropped = new Set(stage.drop.filter((d: unknown) => typeof d === "string"));
  const moved = Object.entries(stage.select).filter(([, v]) => typeof v === "string" && dropped.has(v));
  if (!moved.length) return stage;
  const taken = new Set(moved.map(([, v]) => v));
  const { select, drop, ...rest } = stage;
  const kept = Object.fromEntries(Object.entries(select).filter(([k]) => !moved.some(([m]) => m === k)));
  const left = drop.filter((d: unknown) => !taken.has(d));
  return {
    ...rest,
    ...(Object.keys(kept).length ? { select: kept } : {}),
    take: { ...stage.take, ...Object.fromEntries(moved) },
    ...(left.length ? { drop: left } : {}),
  };
}

/** A stage with its take written as select and drop. */
function withoutTake(stage: Doc): Doc {
  if (!isPlain(stage) || stage.take === undefined) return stage;
  const { take, ...rest } = stage;
  const drop: string[] = [...(stage.drop ?? [])];
  const walk = (m: Doc) => {
    for (const v of Object.values(m)) {
      if (isPlain(v)) walk(v);
      else if (!drop.includes(v as string)) drop.push(v as string);
    }
  };
  walk(take);
  return { ...rest, select: { ...stage.select, ...take }, drop };
}

const isPlain = (x: unknown): x is Doc => x !== null && typeof x === "object" && !Array.isArray(x);

/** A flow's value with each stage's drops sorted: drop is a set, its order is the text's. */
function unordered(F: Flow): unknown {
  return {
    ...F,
    stages: F.stages.map((T) =>
      T.form === "open" ? { ...T, drop: [...T.drop].sort((a, b) => a.path.localeCompare(b.path)) } : T,
    ),
  };
}

/** Every flow in the example flows and the annotated examples: each map with stages that reads cleanly as a flow. */
function everyFlow(): [string, Doc][] {
  const out: [string, Doc][] = files.map((f) => [f, flowFile(f)]);
  const visit = (x: unknown, at: string) => {
    if (Array.isArray(x)) {
      for (const [i, v] of x.entries()) visit(v, `${at}[${i}]`);
    }
    if (!isPlain(x)) return;
    if (Array.isArray(x.stages) && readFlowDoc(x).errs.length === 0) out.push([at, x]);
    for (const [k, v] of Object.entries(x)) visit(v, `${at}.${k}`);
  };
  for (const f of readdirSync(join(SNIPPETS, "examples"))
    .filter((f) => f.endsWith(".yaml"))
    .sort()) {
    visit(parseYaml(readFileSync(join(SNIPPETS, "examples", f), "utf8")), f);
  }
  return out;
}

test("take is select and drop: every example flow reads the same with its pairs written either way", () => {
  let rewritten = 0;
  const flows = everyFlow();
  expect(flows.length).toBeGreaterThan(files.length);
  for (const [at, doc] of flows) {
    const F = flow(doc);
    for (const rewrite of [withTake, withoutTake]) {
      const stages = doc.stages.map(rewrite);
      rewritten += stages.filter((s: Doc, i: number) => s !== doc.stages[i]).length;
      expect(unordered(flow({ ...doc, stages })), `${at} ${rewrite.name}`).toEqual(unordered(F));
    }
  }
  expect(rewritten).toBeGreaterThan(0);
});
