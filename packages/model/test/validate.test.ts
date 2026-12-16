// Validation of a flow, as the book's Documents › Validation defines it: the
// two modes, the report (stages, value ids, missing), Shortfall's two cases,
// a namespace judged as one column, the report as far as a failed fold got,
// and the serde forms. Also `columnFits` and `stageRefusals`, which it uses.
import {
  appendRefusalDoc,
  assemble,
  checkFlow,
  columnFits,
  FIXED_INPUT,
  type Flow,
  missing,
  shortfallDoc,
  stageRefusals,
  VALIDATION_MODES,
  validate,
  validationReportDoc,
  valueIdDoc,
} from "@fdl/model";
import { describe, expect, test } from "vitest";
import { col, contract, flow, flowFile, flowFiles } from "./support.js";

const F32 = "{type: {sig: {tensor: {dkind: float, dtype: f32, rank: 3}}}}";
const BOOL = "{type: {sig: {tensor: {dkind: bool, dtype: bool, rank: 3}}}}";

/** c4: blur, then threshold into mask. */
const C4 = `
accepts: {columns: {image: ${F32}, level: {type: {sig: f64}}}}
yields: {columns: {mask: ${BOOL}}}
stages:
  - select: {x: image}
    update: {image: y}
    op: {accepts: {columns: {x: ${F32}}}, yields: {columns: {y: ${F32}}}}
  - select: {x: image, t: level}
    write: {mask: m}
    op: {accepts: {columns: {x: ${F32}, t: {type: {sig: f64}}}}, yields: {columns: {m: ${BOOL}}}}
`;

/** C4 with only its first stage: mask isn't written yet. */
function c4Prefix(): Flow {
  const F = flow(C4);
  return { ...F, stages: F.stages.slice(0, 1) };
}

const cases = (F: Flow) => (missing(F) ?? []).map((s) => `${s.case}:${s.column}`);

describe("columnFits", () => {
  test("Always fits Maybe, not the reverse, and the type must fit", () => {
    const always = col(contract("{columns: {x: {type: {sig: f64}}}}"), "x");
    const maybe = col(contract("{columns: {x: {occurs: maybe, type: {sig: f64}}}}"), "x");
    const int = col(contract("{columns: {x: {type: {sig: i64}}}}"), "x");
    expect(columnFits(always, maybe, "x")).toEqual([]);
    expect(columnFits(maybe, always, "x").map((p) => p.path)).toEqual(["x"]);
    expect(columnFits(int, always, "x")).toHaveLength(1);
    expect(columnFits(maybe, int, "c", [], ["A", "B"]).map((p) => p.message)).toEqual([
      "required by B, only optional in A",
      expect.stringContaining("doesn't fit"),
    ]);
  });
});

describe("missing(F)", () => {
  test("is empty for every example flow, which is well formed", () => {
    for (const file of flowFiles()) expect(missing(flow(flowFile(file))), file).toEqual([]);
  });

  test("Absent: a required output column Rₙ doesn't declare", () => {
    const short = missing(c4Prefix()) ?? [];
    expect(short).toHaveLength(1);
    expect(short[0]).toMatchObject({ column: "mask", case: "absent", have: null });
    expect(short[0]?.want).toEqual(col(flow(C4).yields, "mask"));
  });

  test("a Maybe output column Rₙ doesn't declare falls short of nothing", () => {
    const F = c4Prefix();
    const Y = contract(`{columns: {mask: {occurs: maybe, type: ${BOOL.slice(7, -1)}}}}`);
    expect(missing({ ...F, yields: Y })).toEqual([]);
  });

  test("Unfit: Rₙ's column doesn't fit, by type or by occurs; have is exit(Rₙ)'s, want yields'", () => {
    const F = flow(C4);
    const f64 = contract("{columns: {mask: {type: {sig: f64}}}}");
    const short = missing({ ...F, yields: f64 }) ?? [];
    expect(short.map((s) => `${s.case}:${s.column}`)).toEqual(["unfit:mask"]);
    expect(short[0]?.have).toEqual(col(checkFlow(F).states[2] ?? null, "mask"));
    expect(short[0]?.want).toEqual(col(f64, "mask"));
    const G = flow(`
accepts: {columns: {s: {occurs: maybe, type: {sig: f64}}}}
yields: {columns: {s: {type: {sig: f64}}}}
stages: []
`);
    expect(cases(G)).toEqual(["unfit:s"]);
  });

  test("is in name order, and a namespace is one column, judged by its contract", () => {
    const F = flow(`
accepts:
  columns:
    meta: {type: {row: {columns: {a: {type: {sig: f64}}, b: {occurs: maybe, type: {sig: f64}}}}}}
    zeta: {type: {sig: f64}}
yields:
  columns:
    zeta: {type: {sig: i64}}
    meta: {type: {row: {columns: {a: {type: {sig: f64}}, b: {type: {sig: f64}}}}}}
    alpha: {type: {sig: f64}}
stages: []
`);
    expect(cases(F)).toEqual(["absent:alpha", "unfit:meta", "unfit:zeta"]);
    expect(missing(F)?.[1]?.have).toEqual(col(F.accepts, "meta"));
  });

  test("judges the exit: a closed output namespace keeps only its columns, so one Rₙ has besides doesn't count", () => {
    const F = flow(`
accepts: {columns: {meta: {type: {row: {columns: {a: {type: {sig: f64}}, extra: {type: {sig: f64}}}}}}}}
yields: {columns: {meta: {type: {row: {columns: {a: {type: {sig: f64}}}}}}}}
stages: []
`);
    expect(missing(F)).toEqual([]);
    expect(checkFlow(F).wellFormed).toBe(true);
  });

  test("is empty exactly when the exit fits yields", () => {
    for (const F of [flow(C4), c4Prefix()]) {
      expect((missing(F) ?? []).length === 0).toBe(checkFlow(F).exit.length === 0);
    }
  });

  test("is null when a stage doesn't apply", () => {
    const F = flow(C4);
    const level = contract(`{columns: {image: ${F32}}}`);
    expect(missing({ ...F, accepts: level })).toBeNull();
  });
});

describe("stageRefusals", () => {
  test("gives a refused stage's records as an append under fixed input does, origin and rule included", () => {
    const F = flow(C4);
    const G = { ...F, stages: [F.stages[1], F.stages[0]] } as Flow;
    // threshold first reads image, f32: fine; then blur updates image: fine. So drop level to refuse stage 1.
    const H: Flow = { ...G, accepts: contract(`{columns: {image: ${F32}}}`) };
    const records = stageRefusals(H, 1);
    expect(records.map((r) => `${r.stage}:${r.case}:${r.column}`)).toEqual(["1:new:level"]);
    const viaAssembly = assemble(H, FIXED_INPUT).results[0];
    expect(viaAssembly?.outcome).toBe("refused");
    if (viaAssembly?.outcome === "refused")
      expect(records.map(appendRefusalDoc)).toEqual(viaAssembly.records.map(appendRefusalDoc));
    expect(records[0]?.rule?.permitted).toBe(false);
  });

  test("is empty for a stage that applies, and refuses a stage that isn't there or follows a refused one", () => {
    const F = flow(C4);
    expect(stageRefusals(F, 2)).toEqual([]);
    expect(() => stageRefusals(F, 3)).toThrow(RangeError);
    expect(() => stageRefusals(F, 0)).toThrow(RangeError);
    const R = { ...F, stages: [F.stages[1], F.stages[0]] } as Flow;
    const bad: Flow = { ...R, accepts: contract(`{columns: {image: ${F32}}}`) };
    expect(() => stageRefusals(bad, 2)).toThrow(/before stage 2/);
  });

  test("works on a flow whose input is open, reporting it as open_row at R", () => {
    const F = flow(C4);
    const open: Flow = { ...F, accepts: { ...F.accepts, undeclared: "allow" } };
    expect(stageRefusals(open, 1).map((r) => `${r.case}:${r.column}`)).toContain("open_row:R");
  });
});

describe("validate(F, mode)", () => {
  test("the modes are complete and prefix", () => {
    expect(VALIDATION_MODES).toEqual(["complete", "prefix"]);
  });

  test("a well-formed flow passes in both modes, with its fold, its value ids and no missing", () => {
    for (const mode of VALIDATION_MODES) {
      const v = validate(flow(C4), mode);
      expect(v.ok).toBe(true);
      expect(v.problems).toEqual([]);
      expect(v.records).toEqual([]);
      expect(v.report.stages).toEqual(checkFlow(flow(C4)).states);
      expect(v.report.valueIds).toHaveLength(3);
      expect(v.report.valueIds[2]?.get("mask")).toEqual({ birth: 2, name: "mask" });
      expect(v.report.missing).toEqual([]);
    }
  });

  test("prefix mode: a shortfall is what is left to do, not a problem", () => {
    const v = validate(c4Prefix(), "prefix");
    expect(v.ok).toBe(true);
    expect(v.problems).toEqual([]);
    expect(v.report.missing?.map((s) => `${s.case}:${s.column}`)).toEqual(["absent:mask"]);
  });

  test("complete mode: each shortfall is a problem at its yields column, and the report says so", () => {
    const v = validate(c4Prefix(), "complete");
    expect(v.ok).toBe(false);
    expect(v.problems.map((p) => [p.path, p.code])).toEqual([["yields.columns.mask", "output_absent"]]);
    expect(v.report.missing).toHaveLength(1);
    const F = flow(C4);
    const unfit = validate({ ...F, yields: contract("{columns: {mask: {type: {sig: f64}}}}") }, "complete");
    expect(unfit.problems.map((p) => [p.path, p.code])).toEqual([["yields.columns.mask", "output_unfit"]]);
    expect(unfit.problems[0]?.message).toContain("yields wants");
  });

  test("a failed fold: the records of the stage that doesn't apply, the report as far as it got, no missing", () => {
    const drop = flow(`
accepts: {columns: {image: ${F32}, level: {type: {sig: f64}}}}
yields: {columns: {mask: ${BOOL}}}
stages:
  - drop: [level]
    op: {}
${C4.split("stages:")[1]}`);
    for (const mode of VALIDATION_MODES) {
      const v = validate(drop, mode);
      expect(v.ok).toBe(false);
      expect(v.problems).toEqual([]);
      expect(v.records.map((r) => `${r.stage}:${r.case}:${r.column}`)).toEqual(["3:gone:level"]);
      expect(v.records[0]?.origin).toBe("entry");
      expect(v.report.stages).toHaveLength(3);
      expect(v.report.valueIds).toHaveLength(3);
      expect(v.report.missing).toBeNull();
    }
  });

  test("an open input or output is a problem at its undeclared key; no stage is folded from an open input", () => {
    const F = flow(C4);
    const open: Flow = {
      ...F,
      accepts: { ...F.accepts, undeclared: "allow" },
      yields: { ...F.yields, undeclared: "allow" },
    };
    const v = validate(open, "prefix");
    expect(v.problems.map((p) => [p.path, p.code])).toEqual([
      ["accepts.undeclared", "open_flow_row"],
      ["yields.undeclared", "open_flow_row"],
    ]);
    expect(v.records).toEqual([]);
    expect(v.report.stages).toHaveLength(1);
    expect(v.report.valueIds).toHaveLength(1);
    expect(v.report.missing).toBeNull();
    const openOut = validate({ ...F, yields: open.yields }, "complete");
    expect(openOut.problems.map((p) => p.code)).toEqual(["open_flow_row"]);
    expect(openOut.records).toEqual([]);
    expect(openOut.report.stages).toHaveLength(3);
    expect(openOut.report.missing).toBeNull();
  });
});

describe("the report's serde form", () => {
  test("value ids, shortfalls and the report, as the book writes them", () => {
    expect(valueIdDoc({ birth: "entry", name: "image" })).toEqual({ birth: "entry", name: "image" });
    expect(valueIdDoc({ birth: 2, name: "mask" })).toEqual({ birth: { stage: 2 }, name: "mask" });
    const [short] = missing(c4Prefix()) ?? [];
    expect(short && shortfallDoc(short)).toEqual({
      column: "mask",
      case: "absent",
      want: { type: { sig: { tensor: { dkind: "bool", dtype: "bool", rank: 3 } } } },
    });
    const doc = validationReportDoc(validate(c4Prefix(), "prefix").report);
    expect(Object.keys(doc)).toEqual(["stages", "value_ids", "missing"]);
    expect(doc.value_ids).toEqual([
      { image: { birth: "entry", name: "image" }, level: { birth: "entry", name: "level" } },
      { level: { birth: "entry", name: "level" }, image: { birth: { stage: 1 }, name: "image" } },
    ]);
    const failed = validationReportDoc({ stages: [], valueIds: [], missing: null });
    expect(failed).toEqual({ stages: [], value_ids: [] });
  });
});
