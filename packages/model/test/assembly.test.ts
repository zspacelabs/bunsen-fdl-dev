// Assembly, as the book's Building a Flow defines it: each case of its tables,
// each coercion rule under each policy, Blocked, all or nothing, the
// refusal records, Example 6 (Assembly) with its stated outcomes, and the
// soundness of appending a flow's stages one by one against its fold.
import {
  type AppendRefusal,
  type AppendResult,
  type AssemblyRules,
  append,
  appendRefusalDoc,
  assemble,
  checkFlow,
  columnDoc,
  FIXED_INPUT,
  type Flow,
  fold,
  type InputEditPolicy,
  permits,
  type ReadError,
  readAssemblyRules,
  rowContractDoc,
  type Transaction,
} from "@fdl/model";
import { describe, expect, test } from "vitest";
import { type Doc, example, flow, flowFile, flowFiles, transaction, y } from "./support.js";

const named = (...names: string[]): InputEditPolicy => ({ named: new Set(names) });
const rules = (extend: InputEditPolicy = "deny", strengthen: InputEditPolicy = "deny"): AssemblyRules => ({
  extend,
  strengthen,
});

/** The records of a refused append, `case:column`; fails on any other outcome. */
function refused(r: AppendResult): AppendRefusal[] {
  if (r.outcome !== "refused") throw new Error(`expected a refusal, got ${r.outcome}`);
  return [...r.records];
}

function cases(r: AppendResult): string[] {
  return refused(r).map((x) => `${x.case}:${x.column}`);
}

function appended(r: AppendResult) {
  if (r.outcome !== "appended") {
    throw new Error(
      `expected an append, got ${r.outcome}: ${JSON.stringify(r.outcome === "refused" ? r.records : r.problems)}`,
    );
  }
  return r;
}

/** F's whole document, as data: to compare before and after. */
function snapshot(F: Flow): unknown {
  return { accepts: rowContractDoc(F.accepts), yields: rowContractDoc(F.yields), stages: F.stages };
}

// ── Example 6: Assembly ──────────────────────────────────────────────────────

describe("Example 6: Assembly", () => {
  const F = flow(example("b6-flow"));
  const cands: Doc = example("b6-appends");
  const cand = (k: string) => transaction(cands[k]);
  const RULES: Record<string, AssemblyRules> = {
    "{}": rules(),
    "extend: allow": rules("allow"),
    "strengthen: allow": rules("deny", "allow"),
    "both allow": rules("allow", "allow"),
  };
  // The book's table: candidate, case(s), outcome under each of the four rules (A appended, R refused).
  const TABLE: [string, string[], string][] = [
    ["read_a", [], "AAAA"],
    ["read_c", ["new:c"], "RARA"],
    ["read_seed", ["gone:seed"], "RRRR"],
    ["read_hint", ["weak_input:hint"], "RRAA"],
    ["read_b", ["weak_stage:b"], "RRRR"],
    ["read_a_i64", ["wrong_type:a"], "RRRR"],
    ["read_a_unit", ["wrong_type:a"], "RRAA"],
    ["read_tmp", ["gone:tmp"], "RRRR"],
    ["read_a_seed", ["gone:seed"], "RRRR"],
  ];

  test.each(TABLE)("%s: its case, and its outcome under each of the four rules", (k, kases, outcomes) => {
    const got = Object.values(RULES).map((r) => append(F, cand(k), r));
    expect(got.map((r) => (r.outcome === "appended" ? "A" : "R")).join("")).toBe(outcomes);
    // Under {} every refused candidate is refused with its own case.
    const first = got[0] as AppendResult;
    if (first.outcome === "refused") expect(cases(first)).toEqual(kases);
    else expect(kases).toEqual([]);
  });

  test("origins: Gone from the entry or stage 1, WeakStage from stage 1, WrongType from the entry", () => {
    const origin = (k: string) => refused(append(F, cand(k), FIXED_INPUT)).map((r) => r.origin);
    expect(origin("read_seed")).toEqual(["entry"]);
    expect(origin("read_tmp")).toEqual([1]);
    expect(origin("read_b")).toEqual([1]);
    expect(origin("read_a_i64")).toEqual(["entry"]);
    expect(origin("read_c")).toEqual([null]);
  });

  test("the two refusal records, in their serde form", () => {
    const recs: Doc[] = example("b6-records");
    const got = ["read_seed", "read_tmp"].flatMap((k) => refused(append(F, cand(k), rules("allow", "allow"))));
    expect(got.map(appendRefusalDoc)).toEqual(recs);
  });

  test("read_c: R₀ gains c as its reader needs it; F′ is well formed, yields unchanged", () => {
    const r = appended(append(F, cand("read_c"), rules("allow")));
    expect(r.edits.map((e) => [e.rule, e.column, e.before, columnDoc(e.after), e.stage])).toEqual([
      ["extend", "c", null, { type: { sig: "f64" } }, 3],
    ]);
    expect(r.flow.accepts.columns.has("c")).toBe(true);
    expect(r.states[2]?.columns.has("c")).toBe(true);
    expect(r.flow.yields).toBe(F.yields);
    expect(checkFlow(r.flow).wellFormed).toBe(true);
    // Named: c permits it; d doesn't, and permitting it would help.
    appended(append(F, cand("read_c"), rules(named("c"))));
    const [rec] = refused(append(F, cand("read_c"), rules(named("d"))));
    expect(rec && appendRefusalDoc(rec).rule).toEqual({
      edit: { extend: { type: { sig: "f64" } } },
      permitted: false,
      blocked: [],
    });
    expect(rec?.fix).toBe("permit c in the extend policy, or declare c on F.accepts");
  });

  test("read_hint: Strengthen only makes hint Always on R₀; the unmarked read stands as written", () => {
    const r = appended(append(F, cand("read_hint"), rules("deny", "allow")));
    expect(r.edits.map((e) => [e.rule, e.column, columnDoc(e.before ?? e.after), columnDoc(e.after)])).toEqual([
      ["strengthen", "hint", { occurs: "maybe", type: { sig: "string" } }, { type: { sig: "string" } }],
    ]);
    expect(r.states[2]?.columns.get("hint")?.occurs).toBe("always");
    const [rec] = refused(append(F, cand("read_hint"), FIXED_INPUT));
    expect(rec?.rule?.permitted).toBe(false);
    expect(rec?.rule?.blocked).toEqual([]);
    expect(rec && appendRefusalDoc(rec).rule).toEqual({
      edit: { strengthen: { type: { sig: "string" } } },
      permitted: false,
      blocked: [],
    });
  });

  test("read_a_unit: Strengthen narrows a to f64 in 0..1; read_a_i64 has no meet, and no rule", () => {
    const r = appended(append(F, cand("read_a_unit"), rules("deny", "allow")));
    expect(columnDoc(r.flow.accepts.columns.get("a") as never)).toEqual({ type: { sig: { f64: { min: 0, max: 1 } } } });
    expect(checkFlow(r.flow).wellFormed).toBe(true);
    const [rec] = refused(append(F, cand("read_a_i64"), rules("allow", "allow")));
    expect(rec?.rule).toBeNull();
    expect(rec?.fix).toBe("none: change the reader or the writer");
    expect(rec?.message).toContain("no meet");
  });

  test("read_a_seed: all or nothing; F is unchanged", () => {
    const before = snapshot(F);
    expect(cases(append(F, cand("read_a_seed"), rules("allow", "allow")))).toEqual(["gone:seed"]);
    expect(snapshot(F)).toEqual(before);
  });

  test("an edit that fails: with stage 2 a Project, Extend for read_c is blocked by stage 2", () => {
    const Fp: Flow = { ...F, stages: [F.stages[0] as Transaction, transaction(example("b6-project-stage"))] };
    expect(fold(Fp.stages, Fp.accepts).refused).toBeNull();
    const failed: Doc[] = example("b6-edit-failed");
    expect(refused(append(Fp, cand("read_c"), rules("allow"))).map(appendRefusalDoc)).toEqual(failed);
    // With extend: deny, the same record, with permitted: false.
    const denied = refused(append(Fp, cand("read_c"), FIXED_INPUT)).map(appendRefusalDoc);
    expect(denied).toEqual([{ ...failed[0], rule: { ...failed[0].rule, permitted: false } }]);
    // Every other candidate has the same outcome as on F.
    for (const k of Object.keys(cands).filter((k) => k !== "read_c")) {
      for (const r of [rules(), rules("allow", "allow")]) {
        expect(append(Fp, cand(k), r).outcome, k).toBe(append(F, cand(k), r).outcome);
      }
    }
  });

  test("Extend into an open namespace: cfg.bias is declared on R₀, and cfg stays open", () => {
    const x = example("b6-extend-open");
    const Fo = flow(x.flow);
    const read = transaction(x.read_bias);
    expect(cases(append(Fo, read, FIXED_INPUT))).toEqual(["new:cfg.bias"]);
    const r = appended(append(Fo, read, rules("allow")));
    const cfg = r.flow.accepts.columns.get("cfg");
    expect(cfg?.type.kind === "row" && cfg.type.row.undeclared).toBe("allow");
    expect(cfg?.type.kind === "row" && [...cfg.type.row.columns.keys()]).toEqual(["gain", "bias"]);
    expect(r.edits.map((e) => `${e.rule}:${e.column}`)).toEqual(["extend:cfg.bias"]);
    // A named policy names the nested column by its path.
    appended(append(Fo, read, rules(named("cfg.bias"))));
    expect(refused(append(Fo, read, rules(named("bias"))))[0]?.rule?.permitted).toBe(false);
  });
});

// ── the cases ────────────────────────────────────────────────────────────────

const BASE = `
accepts:
  columns:
    a: {type: {sig: f64}}
    m: {occurs: maybe, type: {sig: f64}}
    ns: {type: {row: {columns: {p: {type: {sig: f64}}}}}}
    opt: {occurs: maybe, type: {row: {columns: {p: {type: {sig: f64}}}}}}
    open: {type: {row: {undeclared: allow, columns: {p: {type: {sig: f64}}}}}}
stages:
  - label: writes w, Always
    select: {x: a}
    write: {w: y}
    op:
      accepts: {columns: {x: {type: {sig: f64}}}}
      yields: {columns: {y: {type: {sig: {f64: {min: 0}}}}}}
`;

const base = () => flow(y(BASE));
const tx = (doc: string) => transaction(y(doc));
const read = (path: string, sig = "f64", occurs = "always") =>
  tx(`{select: {v: "${path}"}, op: {accepts: {columns: {v: {occurs: ${occurs}, type: {sig: ${sig}}}}}}}`);

describe("the select cases", () => {
  test("Guaranteed: declared, and fits the need", () => {
    appended(append(base(), read("a"), FIXED_INPUT));
    appended(append(base(), read("ns.p"), FIXED_INPUT));
    appended(append(base(), read("w"), FIXED_INPUT));
  });

  test("WrongType, written by a stage: refused under any rules, origin the stage", () => {
    const r = refused(append(base(), read("w", "i64"), rules("allow", "allow")));
    expect(r.map((x) => [x.case, x.column, x.origin, x.rule])).toEqual([["wrong_type", "w", 1, null]]);
    expect(r[0]?.message).toContain("isn't carried unchanged");
  });

  test("New in a namespace the input doesn't declare Always: Extend's Given fails, no rule", () => {
    for (const p of ["opt.q", "nope.q", "a.q"]) {
      const [r] = refused(append(base(), read(p), rules("allow")));
      expect([r?.case, r?.rule]).toEqual(["new", null]);
    }
    // In an Always namespace it applies; the parent being open doesn't matter.
    expect(appended(append(base(), read("ns.q"), rules("allow"))).edits[0]?.column).toBe("ns.q");
    expect(appended(append(base(), read("open.q"), rules("allow"))).edits[0]?.column).toBe("open.q");
  });

  test("New, read by a project or by a transaction with no op: nothing for Extend to add", () => {
    expect(cases(append(base(), tx("{project: {x: c}}"), rules("allow")))).toEqual(["new:c"]);
    expect(refused(append(base(), tx("{project: {x: c}}"), rules("allow")))[0]?.rule).toBeNull();
    const r = refused(append(base(), tx("{select: {v: c}, write: {d: v}}"), rules("allow")));
    expect(r.map((x) => [x.case, x.column, x.rule])).toContainEqual(["new", "c", null]);
  });

  test("Gone in a project's read: the source, dropped by stage 1", () => {
    const F = flow(y(`${BASE}\n  - {drop: [a]}`));
    expect(cases(append(F, tx("{project: {x: a}}"), rules("allow")))).toEqual(["gone:a"]);
  });

  test("several needs of one new column: Extend adds their meet, once", () => {
    const T = tx(`
select: {u: c, v: c}
op:
  accepts:
    columns:
      u: {type: {sig: {f64: {min: 0}}}}
      v: {occurs: maybe, type: {sig: {f64: {max: 1}}}}
`);
    const r = appended(append(base(), T, rules("allow")));
    expect(r.edits.map((e) => columnDoc(e.after))).toEqual([{ type: { sig: { f64: { min: 0, max: 1 } } } }]);
    // No meet: Extend's Given fails, and c is New with no rule.
    const none = tx(`
select: {u: c, v: c}
op: {accepts: {columns: {u: {type: {sig: f64}}, v: {type: {sig: i64}}}}}
`);
    expect(refused(append(base(), none, rules("allow"))).map((x) => [x.case, x.rule])).toEqual([
      ["new", null],
      ["new", null],
    ]);
  });

  test("WeakInput through a Maybe namespace: Strengthen narrows the column, not the namespace, so no rule", () => {
    const [r] = refused(append(base(), read("opt?.p"), rules("allow", "allow")));
    expect([r?.case, r?.column, r?.rule]).toEqual(["weak_input", "opt.p", null]);
    expect(r?.fix).toContain("make opt Always");
    // Read as optional, the type still narrows.
    const optional = tx(
      `{select: {v?: opt?.p}, op: {accepts: {columns: {v: {occurs: maybe, type: {sig: {f64: {min: 0}}}}}}}}`,
    );
    const narrow = appended(append(base(), optional, rules("deny", "allow")));
    expect(narrow.edits.map((e) => `${e.rule}:${e.column}`)).toEqual(["strengthen:opt.p"]);
  });

  test("WeakStage of a column moved from the input: its origin is the entry, and no rule", () => {
    const F = flow(y(`${BASE}\n  - {project: {k?: m?}, carry: true}`));
    const [r] = refused(append(F, read("k"), rules("allow", "allow")));
    expect([r?.case, r?.origin, r?.rule]).toEqual(["weak_stage", "entry", null]);
  });
});

describe("the edit cases", () => {
  const out = (o: string, ...more: string[]) =>
    tx(
      `{write: {${[o, ...more].map((p, i) => `"${p}": y${i}`).join(", ")}}, op: {yields: {columns: {${[o, ...more].map((_, i) => `y${i}: {type: {sig: f64}}`).join(", ")}}}}}`,
    );
  const upd = (o: string) => tx(`{update: {"${o}": y}, op: {yields: {columns: {y: {type: {sig: f64}}}}}}`);

  test("WriteNew and UpdateDeclared are fine", () => {
    appended(append(base(), out("z"), FIXED_INPUT));
    appended(append(base(), out("ns.z"), FIXED_INPUT));
    appended(append(base(), upd("a"), FIXED_INPUT));
    appended(append(base(), upd("ns.p"), FIXED_INPUT));
  });

  test("WriteDeclared (with the written value's origin), UpdateUndeclared, DropUndeclared", () => {
    const r = refused(append(base(), out("w"), rules("allow", "allow")));
    expect(r.map((x) => [x.case, x.column, x.origin, x.stage])).toEqual([["write_declared", "w", 1, 2]]);
    expect(cases(append(base(), upd("z"), FIXED_INPUT))).toEqual(["update_undeclared:z"]);
    expect(cases(append(base(), tx("{drop: [z]}"), FIXED_INPUT))).toEqual(["drop_undeclared:z"]);
  });

  test("ParentWeak and ParentOpen", () => {
    expect(cases(append(base(), out("opt.z"), FIXED_INPUT))).toEqual(["parent_weak:opt.z"]);
    expect(cases(append(base(), out("nope.z"), FIXED_INPUT))).toEqual(["parent_weak:nope.z"]);
    expect(cases(append(base(), upd("opt?.p"), FIXED_INPUT))).toEqual(["parent_weak:opt.p"]);
    expect(cases(append(base(), out("open.z"), FIXED_INPUT))).toEqual(["parent_open:open.z"]);
    expect(cases(append(base(), tx("{drop: [open.p]}"), FIXED_INPUT))).toEqual(["parent_open:open.p"]);
  });

  test("OpMismatch, TargetConflict and OpenRow", () => {
    expect(cases(append(base(), tx("{select: {v: a}, op: {}}"), FIXED_INPUT))).toEqual(["op_mismatch:v"]);
    expect(cases(append(base(), tx("{drop: [ns, ns.p]}"), FIXED_INPUT))).toEqual(["target_conflict:ns"]);
    expect(cases(append(base(), tx("{op: {accepts: {undeclared: allow, columns: {}}}}"), FIXED_INPUT))).toEqual([
      "open_row:op.accepts",
    ]);
  });

  test("all or nothing: one refused column refuses the append, even with an accepted edit", () => {
    const T = tx(`
select: {u: c, v: a}
op: {accepts: {columns: {u: {type: {sig: f64}}, v: {type: {sig: f64}}}}}
`);
    const F = flow(y(`${BASE}\n  - {drop: [a]}`));
    const before = snapshot(F);
    // c would be added by Extend, so only a, gone, is refused.
    expect(cases(append(F, T, rules("allow")))).toEqual(["gone:a"]);
    expect(snapshot(F)).toEqual(before);
  });
});

describe("marks are judged at Rₙ′", () => {
  test("a column Extend adds is marked as it is added: a Maybe need is read with ?", () => {
    const need = (src: string) =>
      tx(`{select: {"v?": "${src}"}, op: {accepts: {columns: {v: {occurs: maybe, type: {sig: f64}}}}}}`);
    expect(cases(append(base(), need("c"), rules("allow")))).toEqual(["unmarked:c"]);
    appended(append(base(), need("c?"), rules("allow")));
  });
});

// ── the rules under each policy ──────────────────────────────────────────────

describe("the coercion rules, under each policy", () => {
  test("permits", () => {
    expect(permits("deny", "a")).toBe(false);
    expect(permits("allow", "a")).toBe(true);
    expect(permits(named("a", "b"), "a")).toBe(true);
    expect(permits(named("b"), "a")).toBe(false);
  });

  const POLICIES: [string, InputEditPolicy, boolean][] = [
    ["deny", "deny", false],
    ["allow", "allow", true],
    ["named, naming it", named("c", "m", "a"), true],
    ["named, not naming it", named("other"), false],
  ];

  test.each(POLICIES)("Extend, %s", (_, p, ok) => {
    const r = append(base(), read("c"), rules(p, "allow"));
    expect(r.outcome).toBe(ok ? "appended" : "refused");
    if (!ok) expect(refused(r)[0]?.rule).toMatchObject({ permitted: false, blocked: [] });
  });

  test.each(POLICIES)("Strengthen (WeakInput), %s", (_, p, ok) => {
    const r = append(base(), read("m"), rules("allow", p));
    expect(r.outcome).toBe(ok ? "appended" : "refused");
    if (!ok) expect(refused(r).map((x) => [x.case, x.rule?.permitted])).toEqual([["weak_input", false]]);
  });

  test.each(POLICIES)("Strengthen (WrongType), %s", (_, p, ok) => {
    const r = append(base(), read("a", "{f64: {finite: true}}"), rules("allow", p));
    expect(r.outcome).toBe(ok ? "appended" : "refused");
    if (ok)
      expect(columnDoc(appended(r).flow.accepts.columns.get("a") as never)).toEqual({
        type: { sig: { f64: { finite: true } } },
      });
  });

  test("the rules are independent: each column judged on its own rule's policy", () => {
    const T = tx(`
select: {u: c, v: m}
op: {accepts: {columns: {u: {type: {sig: f64}}, v: {type: {sig: f64}}}}}
`);
    expect(cases(append(base(), T, rules("allow")))).toEqual(["weak_input:m"]);
    expect(cases(append(base(), T, rules("deny", "allow")))).toEqual(["new:c"]);
    const r = appended(append(base(), T, rules("allow", "allow")));
    expect(r.edits.map((e) => `${e.rule}:${e.column}`).sort()).toEqual(["extend:c", "strengthen:m"]);
  });
});

describe("Blocked", () => {
  test("a drop of the namespace stops Extend; permitting it wouldn't help", () => {
    const F = flow(y(`${BASE}\n  - {drop: [ns]}`));
    for (const p of ["allow", "deny"] as const) {
      const [r] = refused(append(F, read("ns.q"), rules(p)));
      expect(r?.rule?.blocked).toEqual([{ stage: 2, why: "stage 2 drops ns, and ns.q with it" }]);
      expect(r?.rule?.permitted).toBe(p === "allow");
      expect(r?.fix).toBe("keep ns.q through stage 2");
      if (p === "deny") expect(r?.message).toContain("permitting it wouldn't help");
    }
  });

  test("a project that moves the namespace, an update that replaces it", () => {
    const moved = flow(y(`${BASE}\n  - {project: {cfg: ns}, carry: true}`));
    expect(refused(append(moved, read("ns.q"), rules("allow")))[0]?.rule?.blocked).toEqual([
      { stage: 2, why: "stage 2's project moves ns.q to cfg.q" },
    ]);
    const replaced = flow(
      y(
        `${BASE}\n  - {update: {ns: y}, op: {yields: {columns: {y: {type: {row: {columns: {p: {type: {sig: f64}}}}}}}}}}`,
      ),
    );
    expect(refused(append(replaced, read("ns.q"), rules("allow")))[0]?.rule?.blocked).toEqual([
      { stage: 2, why: "stage 2 updates ns, which replaces ns.q" },
    ]);
  });
});

// ── F, T₁ … Tₙ and yields ────────────────────────────────────────────────────

describe("what an append never changes", () => {
  test("T₁ … Tₙ and F.yields are the same objects in F′; F itself is unchanged", () => {
    const F = flow(example("b6-flow"));
    const before = snapshot(F);
    const r = appended(append(F, transaction(example("b6-appends").read_c), rules("allow")));
    for (const [i, T] of F.stages.entries()) expect(r.flow.stages[i]).toBe(T);
    expect(r.flow.stages).toHaveLength(F.stages.length + 1);
    expect(r.flow.yields).toBe(F.yields);
    expect(r.flow.label).toBe(F.label);
    expect(snapshot(F)).toEqual(before);
  });

  test("a flow that isn't prefix well formed is invalid: an open input, or a stage that doesn't apply", () => {
    const open = flow(y("accepts: {undeclared: allow, columns: {}}"));
    expect(append(open, tx("{drop: [a]}"), FIXED_INPUT)).toMatchObject({ outcome: "invalid" });
    const bad = flow(y("stages: [{drop: [a]}]"));
    const r = append(bad, tx("{project: {}}"), FIXED_INPUT);
    expect(r.outcome === "invalid" && r.problems).toEqual(["stage 1 doesn't apply: drop_undeclared a"]);
  });
});

// ── soundness ────────────────────────────────────────────────────────────────

const FLOWS: [string, Doc][] = [
  ...["b5-flow", "b6-flow", "b10-renames", "b12-flow", "c4-row-process-flow-contract"].map((id): [string, Doc] => [
    id,
    example(id),
  ]),
  ...flowFiles().map((f): [string, Doc] => [f, flowFile(f)]),
];

describe("soundness: appending a flow's stages one by one from accepts, under Deny, is its fold", () => {
  test.each(FLOWS)("%s", (_, doc) => {
    const F = flow(doc);
    const f = fold(F.stages, F.accepts);
    expect(f.refused).toBeNull();
    const { results, flow: G } = assemble(F, FIXED_INPUT);
    expect(results.map((r) => r.outcome)).toEqual(F.stages.map(() => "appended"));
    results.forEach((r, i) => {
      const a = appended(r);
      expect(a.edits).toEqual([]);
      expect(a.states.map(rowContractDoc)).toEqual(f.states.slice(0, i + 2).map(rowContractDoc));
    });
    expect(G.accepts).toBe(F.accepts);
    expect(G.stages).toEqual(F.stages);
  });

  test("a refused stage is refused by the append too, on the same columns", () => {
    const F = flow(y(`${BASE}\n  - {select: {v: gone}, write: {z: v}}\n  - {drop: [a]}`));
    const f = fold(F.stages, F.accepts);
    const { results } = assemble(F, FIXED_INPUT);
    expect(results.map((r) => r.outcome)).toEqual(["appended", "refused"]);
    expect(refused(results[1] as AppendResult).map((r) => r.column)).toEqual(f.refused?.records.map((r) => r.column));
  });
});

describe("AssemblyRulesDoc", () => {
  const readRules = (x: unknown) => {
    const errs: ReadError[] = [];
    const r = readAssemblyRules(x, "", errs);
    return { r, errs: errs.map((e) => e.path) };
  };

  test("omitted policies are deny; named becomes a set", () => {
    expect(readRules(undefined).r).toEqual(FIXED_INPUT);
    expect(readRules({}).r).toEqual(FIXED_INPUT);
    const { r, errs } = readRules(y("{extend: {named: [gain, dt]}, strengthen: allow}"));
    expect(errs).toEqual([]);
    expect(r).toEqual({ extend: { named: new Set(["gain", "dt"]) }, strengthen: "allow" });
  });

  test("bad policies are refused with their paths", () => {
    expect(readRules(y("{extend: maybe, other: 1, strengthen: {named: [a, a, b.c]}}")).errs).toEqual([
      "other",
      "extend",
      "strengthen.named[1]",
      "strengthen.named[2]",
    ]);
  });
});
