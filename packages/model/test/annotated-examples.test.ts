// The fdl book's annotated examples: every example file of the snippets
// crate (which the book includes) is read, and each outcome its notes state is
// checked with the model. The model has no liveness; for example 7 this
// checks the value ids its stated outcomes rest on, and for example 6 the
// folds its appends rest on (assembly.test.ts appends its candidates). The
// template examples are checked by @fdl/templates.
import {
  apply,
  checkFlow,
  columnMeet,
  exact,
  exit,
  exitFits,
  fits,
  fold,
  leaves,
  outIds,
  processFits as processFitsWhy,
  type RefusalRecord,
  type Row,
  type RowContract,
  readRowContract,
  readTransaction,
  restrict,
  rowContractDoc,
  satisfies,
  type Transaction,
  transactionDoc,
  type Verdicts,
  valueIds as valueIdsOf,
  valueIdText,
  verdicts as verdictsOf,
  wellFormed,
  withColumn,
} from "@fdl/model";
import { describe, expect, test } from "vitest";
import { col, contract, type Doc, errorPaths, example, flow, names, nsRow, one, row, transaction } from "./support.js";

const plain = rowContractDoc;

function verdicts(r: Row, R: RowContract): Verdicts {
  return verdictsOf(satisfies(r, R));
}

const HOLDS = { variant: "pass", sig: "pass", checks: "pass" };
const FAILS = { variant: "fail", sig: "fail", checks: "fail" };

const clone = (x: Doc): Doc => structuredClone(x);

/** `r ⊨ R` releasing S, to checks. */
function holdsReleasing(r: Row, R: RowContract, S: string[]): boolean {
  const less: RowContract = {
    undeclared: R.undeclared,
    columns: new Map([...R.columns].filter(([c]) => !S.includes(c))),
  };
  return S.every((c) => !r.has(c)) && verdicts(r, less).checks === "pass";
}

/** The last row state of a fold that must not be refused. */
function folded(stages: readonly Transaction[], R: RowContract): RowContract[] {
  const f = fold(stages, R);
  expect(f.refused).toBeNull();
  return [...f.states];
}

function cases(records: readonly RefusalRecord[]): string[] {
  return records.map((r) => `${r.case}:${r.column}`);
}

/** The state at `i`, which must exist. */
function at(states: readonly RowContract[], i: number): RowContract {
  const R = states[i];
  if (!R) throw new Error(`no row state ${i}`);
  return R;
}

/**
 * The value ids of a flow's row states, each id written birth/path, and the
 * ids each stage reads.
 */
function valueIds(F: { stages: readonly Transaction[]; accepts: RowContract }) {
  const ids = valueIdsOf(F.stages, F.accepts);
  return {
    sigma: ids.sigma.map((m) => new Map([...m].map(([p, id]) => [p, valueIdText(id)]))),
    readIds: ids.readIds.map((xs) => xs.map(valueIdText)),
  };
}

const table = (m: Map<string, string> | undefined) => Object.fromEntries([...(m ?? [])].sort());

describe("annotated examples", () => {
  test("Example 1: the row table, and releasing", () => {
    const R = contract(example("b1-contract"));
    const r1x = example("b1-row");
    const variant = (f: (x: Doc) => void) => {
      const x = clone(r1x);
      f(x);
      return row(x);
    };
    const r = {
      r1: row(r1x),
      r2: variant((x) => delete x.bias),
      r3: variant((x) => delete x.image),
      r4: variant((x) => {
        x.note = "string";
      }),
      r5: variant((x) => delete x.meta.row.run_id),
      r6: variant((x) => {
        x.image = { tensor_data: x.image.tensor };
      }),
      r7: variant((x) => {
        x.image.tensor.dtype = "f16";
      }),
      r8: variant((x) => {
        x.gain.f64 = 9;
      }),
      r9: variant((x) => {
        x.gain = { i64: 1 };
      }),
    };
    expect(verdicts(r.r1, R)).toEqual(HOLDS);
    expect(verdicts(r.r2, R)).toEqual(HOLDS);
    expect(verdicts(r.r3, R)).toEqual(FAILS);
    expect(verdicts(r.r4, R)).toEqual(FAILS);
    expect(verdicts(r.r5, R)).toEqual(FAILS);
    expect(verdicts(r.r6, R)).toEqual(FAILS);
    expect(verdicts(r.r7, R)).toEqual({ variant: "pass", sig: "fail", checks: "fail" });
    expect(verdicts(r.r8, R)).toEqual({ variant: "pass", sig: "pass", checks: "fail" });
    expect(verdicts(r.r9, R)).toEqual(FAILS);

    expect(holdsReleasing(r.r3, R, ["image"])).toBe(true);
    expect(holdsReleasing(r.r1, R, ["image"])).toBe(false);
  });

  test("Example 2: row fit, value-type fit and process fit", () => {
    const x = example("b2-contracts");
    const [A, B, C, D] = ["A", "B", "C", "D"].map((k) => contract(x[k])) as [
      RowContract,
      RowContract,
      RowContract,
      RowContract,
    ];
    const fit = (R1: RowContract, R2: RowContract) => fits(R1, R2).length === 0;
    const why = (R1: RowContract, R2: RowContract) =>
      fits(R1, R2)
        .map((w) => w.path)
        .sort();
    expect(fit(A, B)).toBe(true);
    expect(why(B, A)).toEqual(["x", "z"]);
    expect(fit(A, C)).toBe(true);
    expect(why(C, A)).toEqual(["(root)", "y"]);
    expect(why(C, D)).toEqual(["z"]);
    expect(fit(D, C)).toBe(true);

    // Value-type fit is exact on sigs; checks play no part.
    const rank2 = clone(x.A);
    rank2.columns.x.type.sig.tensor_data.rank = 2;
    for (const R of [A, B, C, D]) expect(fit(contract(rank2), R)).toBe(false);
    const checked = clone(x.A);
    checked.columns.x.type.checks = [{ check: "finite" }];
    expect(fit(contract(checked), B)).toBe(true);

    // P ≤ op ⇔ op.accepts ≤ P.accepts and P.yields ≤ op.yields
    type P = { accepts: RowContract; yields: RowContract };
    const processFits = (P: P, op: P) => fit(op.accepts, P.accepts) && fit(P.yields, op.yields);
    expect(processFits({ accepts: B, yields: A }, { accepts: A, yields: B })).toBe(true);
    expect(processFits({ accepts: A, yields: B }, { accepts: B, yields: A })).toBe(false);
    // The model's processFits gives the reasons.
    expect(processFitsWhy({ accepts: B, yields: A }, { accepts: A, yields: B })).toEqual([]);
    expect(processFitsWhy({ accepts: A, yields: B }, { accepts: B, yields: A })).not.toEqual([]);
  });

  test("Example 3: one transaction, its result, a filling process and a project", () => {
    const R = contract(example("b3-row-contract"));
    const tx = example("b3-transaction");
    expect(Object.keys(tx)).toEqual(["label", "description", "select", "take", "write", "update", "op"]);
    const T = transaction(tx);
    if (T.form !== "open" || !T.op) throw new Error("expected an open transaction with an op");
    // take is select and drop: written back, it is select and drop.
    expect(transactionDoc(T)).toMatchObject({ select: { img: "image", g: "gain" }, drop: ["gain"] });
    expect(transactionDoc(T)).not.toHaveProperty("take");
    expect(wellFormed(T)).toEqual([]);
    const res = apply(T, R);
    expect(res.records).toEqual([]);
    const R1 = res.result as RowContract;
    expect(plain(R1)).toEqual(plain(contract(example("b3-result"))));
    expect([...T.select.values()].map((b) => b.source.path).sort()).toEqual(["gain", "image"]);
    expect(
      res.marks
        .filter((m) => m.mark === "carried")
        .map((m) => m.name)
        .sort(),
    ).toEqual(["note", "seed"]);
    expect(R1.columns.has("peak")).toBe(false);

    // Unbound, the same transaction folds the same.
    const unboundX = clone(tx);
    delete unboundX.op.process;
    delete unboundX.op.config;
    expect(plain(apply(transaction(unboundX), R).result as RowContract)).toEqual(plain(R1));
    // A config without a process is refused by doc_to_ir.
    expect(errorPaths(readTransaction, { ...unboundX, op: { ...unboundX.op, config: { clamp: true } } })).toEqual([
      "op.config",
    ]);

    // A process that also accepts an optional mask fits the op.
    const Pin = clone(tx.op.accepts);
    Pin.columns.mask = { occurs: "maybe", type: { sig: { tensor: { dkind: "bool", dtype: "bool", rank: 3 } } } };
    expect(fits(T.op.accepts, contract(Pin))).toEqual([]);
    expect(fits(T.op.yields, T.op.yields)).toEqual([]);

    // Project at T(R).
    const K = transaction(example("b3-project"));
    const pres = apply(K, R1);
    expect(pres.records).toEqual([]);
    expect(names(pres.result).sort()).toEqual(["histogram", "picture"]);
    expect((plain(pres.result as RowContract).columns as Doc).picture).toEqual((plain(R1).columns as Doc).image);
    expect(
      pres.marks
        .filter((m) => m.after === null)
        .map((m) => m.name)
        .sort(),
    ).toEqual(["note", "seed"]);
    expect(errorPaths(readTransaction, { project: { a: "a" }, drop: ["b"] })).toEqual(["drop"]);
  });

  test("Example 4: each refused transaction, and the refusals before any contract rule", () => {
    const R = contract(example("b3-row-contract"));
    const txs = example("b4-transactions");
    const got = Object.fromEntries(Object.keys(txs).map((k) => [k, cases(apply(transaction(txs[k]), R).records)]));
    expect(got).toEqual({
      unfed_input: ["op_mismatch:g"],
      missing_output: ["op_mismatch:histogram"],
      update_and_drop: ["target_conflict:seed"],
      open_op_row: ["open_row:op.accepts"],
      write_declared: ["write_declared:seed"],
      update_undeclared: ["update_undeclared:mask"],
      drop_undeclared: ["drop_undeclared:mask"],
      wrong_type: ["wrong_type:gain"],
      not_in_row: ["new:mask"],
      required_read_of_optional: ["weak_input:note"],
      unmarked_read: ["unmarked:note", "unmarked:n"],
      optional_read_of_optional: [],
    });

    expect(errorPaths(readTransaction, { label: "two\nlines", op: {} })).toEqual(["label"]);
    expect(errorPaths(readTransaction, { op: { config: { by: 2 } } })).toEqual(["op.config"]);
    expect(errorPaths(readTransaction, { project: { a: "a" }, drop: ["b"] })).toEqual(["drop"]);
    expect(errorPaths(readTransaction, { select: { x: "image" }, take: { x: "gain" } })).toEqual(["take.x"]);
    expect(errorPaths(readRowContract, { columns: { a: { occurs: "sometimes", type: { sig: "unit" } } } })).toEqual([
      "columns.a.occurs",
    ]);
    expect(errorPaths(readRowContract, { columns: { a: { presence: "maybe", type: { sig: "unit" } } } })).toEqual([
      "columns.a.presence",
    ]);
  });

  test("Example 5: the flow folds to its yields; the exit releases its parameter", () => {
    const x = example("b5-flow");
    expect(Object.keys(x)).toEqual(["label", "description", "accepts", "yields", "stages"]);
    const F = flow(x);
    const [s0, s1] = F.stages;
    expect(s0?.form === "open" && s0.op?.process).toBe("gaussian_blur");
    expect(s1?.form === "open" && s1.op?.process).toBeNull();
    const states = folded(F.stages, F.accepts);
    expect(states.map((R) => names(R).sort())).toEqual([
      ["image", "level", "note"],
      ["image", "level", "note"],
      ["image", "level", "mask", "note"],
    ]);
    expect(plain(at(states, 1))).toEqual(plain(at(states, 0)));
    // R₂ still has level; the implicit final select releases it.
    expect(at(states, 2).columns.has("level")).toBe(true);
    expect(exitFits(at(states, 2), F.yields)).toEqual([]);
    // Without stage 2, mask is missing: not well formed.
    const noMask = folded(F.stages.slice(0, 1), F.accepts);
    expect(exitFits(at(noMask, 1), F.yields).map((w) => w.path)).toEqual(["mask"]);
  });

  test("Example 6: each candidate's case, and the folds the rules depend on", () => {
    const F = flow(example("b6-flow"));
    const base = folded(F.stages, F.accepts);
    const R0 = F.accepts;
    const R2 = at(base, 2);
    expect(plain(R2)).toEqual(plain(F.yields));
    const { sigma } = valueIds(F);
    expect(sigma[2]?.get("hint")).toBe("entry/hint");
    expect(sigma[2]?.get("b")).toBe("1/b");

    const cands = example("b6-appends");
    const atR2 = (k: string) => cases(apply(transaction(cands[k]), R2).records);
    const need = (k: string) => {
      const T = transaction(cands[k]);
      if (T.form !== "open" || !T.op) throw new Error(`${k}: expected an op`);
      return col(T.op.accepts, "x");
    };
    expect(atR2("read_a")).toEqual([]);
    // New: in neither R₂ nor R₀.
    expect(atR2("read_c")).toEqual(["new:c"]);
    expect(R0.columns.has("c")).toBe(false);
    // Gone: not in R₂, in R₀, origin Entry.
    expect(atR2("read_seed")).toEqual(["new:seed"]);
    expect(R0.columns.has("seed")).toBe(true);
    // WeakInput: Maybe, carried unchanged from R₀.
    expect(atR2("read_hint")).toEqual(["weak_input:hint"]);
    // WeakStage: Maybe, written by stage 1.
    expect(atR2("read_b")).toEqual(["weak_input:b"]);
    expect(atR2("read_a_i64")).toEqual(["wrong_type:a"]);
    // Strengthen as a meet: a carried input column narrowed to what the reader needs.
    expect(atR2("read_a_unit")).toEqual(["wrong_type:a"]);
    const narrowed = columnMeet(col(R0, "a"), need("read_a_unit"));
    expect(narrowed).not.toBeNull();
    if (!narrowed) return;
    expect(plain(one(narrowed)).columns).toEqual({ x: { type: { sig: { f64: { min: 0, max: 1 } } } } });
    const R0n: RowContract = {
      undeclared: "deny",
      columns: new Map([...R0.columns].map(([c, x]) => [c, c === "a" ? narrowed : x])),
    };
    const refolded = folded(F.stages, R0n);
    expect(cases(apply(transaction(cands.read_a_unit), at(refolded, 2)).records)).toEqual([]);
    expect(exitFits(at(refolded, 2), F.yields)).toEqual([]);
    expect(columnMeet(col(R0, "a"), need("read_a_i64"))).toBeNull();
    // Gone: not in R₂, but in R₁, written by stage 1 and dropped by stage 2.
    expect(atR2("read_tmp")).toEqual(["new:tmp"]);
    expect(at(base, 1).columns.has("tmp")).toBe(true);
    expect(sigma[1]?.get("tmp")).toBe("1/tmp");
    const s1 = F.stages[1];
    expect(s1?.form === "open" && s1.drop.some((d) => d.path === "tmp")).toBe(true);
    expect(atR2("read_a_seed")).toEqual(["new:seed"]);

    const edited = (edit: (cs: Doc) => void) => {
      const x = example("b6-flow");
      edit(x.accepts.columns);
      return flow(x);
    };
    // Extend for read_c: every earlier stage still applies, c reaches R₂′, and stage 3 is guaranteed.
    const Fc = edited((cs) => {
      cs.c = cands.read_c.op.accepts.columns.x;
    });
    const fc = folded([...Fc.stages, transaction(cands.read_c)], Fc.accepts);
    expect(at(fc, 2).columns.has("c") && at(fc, 3).columns.has("c")).toBe(true);
    // yields is unchanged; the exit releases c, and the flow is still well formed.
    expect(exitFits(at(fc, 3), F.yields)).toEqual([]);
    // Strengthen for read_hint: hint is Always through R₂′, and stage 3 is guaranteed.
    const Fh = edited((cs) => delete cs.hint.occurs);
    const fh = folded([...Fh.stages, transaction(cands.read_hint)], Fh.accepts);
    expect(col(at(fh, 2), "hint").occurs).toBe("always");
    expect(exitFits(at(fh, 3), F.yields)).toEqual([]);
    // An edit that fails: with stage 2 a Project, R₂ is unchanged, but
    // Extend's edit for read_c doesn't reach R₂: stage 2 doesn't keep c.
    const projectStage = transaction(example("b6-project-stage"));
    const stagesP = [F.stages[0] as Transaction, projectStage];
    expect(plain(at(folded(stagesP, F.accepts), 2))).toEqual(plain(R2));
    const fp = folded(stagesP, Fc.accepts);
    expect(at(fp, 2).columns.has("c")).toBe(false);
    const failed: Doc[] = example("b6-edit-failed");
    expect(
      failed.map((r) => [r.case, r.column, r.rule.permitted, r.rule.blocked.map((b: { stage: number }) => b.stage)]),
    ).toEqual([["new", "c", true, [2]]]);
    // The attempted edit adds c with the contract its reader needs.
    expect(failed[0].rule.edit).toEqual({ extend: cands.read_c.op.accepts.columns.x });

    // Extend into an open namespace: cfg is open, and declares no bias.
    const open = example("b6-extend-open");
    const Fo = flow(open.flow);
    const read = transaction(open.read_bias);
    const fo = folded(Fo.stages, Fo.accepts);
    expect(cases(apply(read, at(fo, 1)).records)).toEqual(["new:cfg.bias"]);
    // The edit declares bias in cfg, which stays open; every stage still applies, and the read is guaranteed.
    const q = col(read.form === "open" ? (read.op?.accepts ?? null) : null, "b");
    const R0o = withColumn(Fo.accepts, "cfg.bias", q);
    expect(nsRow(col(R0o, "cfg").type).undeclared).toBe("allow");
    const foo = folded(Fo.stages, R0o);
    expect(cases(apply(read, at(foo, 1)).records)).toEqual([]);
    expect(exitFits(at(foo, 1), Fo.yields)).toEqual([]);
    // The caller is checked at entry: a hidden bias of the wrong kind passes R₀, and not R₀′.
    const image = { tensor: { dkind: "float", dtype: "f32", shape: [3, 4, 4] } };
    const hidden = row({ image, cfg: { row: { gain: "f64", bias: "string" } } });
    expect(verdicts(hidden, Fo.accepts)).toEqual(HOLDS);
    expect(verdicts(hidden, R0o).variant).toBe("fail");
    expect(verdicts(row({ image, cfg: { row: { gain: "f64", bias: "f64" } } }), R0o)).toEqual(HOLDS);
    // No probing: a caller whose cfg is open without bias fits R₀, not R₀′.
    expect(fits(Fo.accepts, Fo.accepts)).toEqual([]);
    expect(fits(Fo.accepts, R0o).map((p) => p.path)).toEqual(["cfg.bias"]);

    // The refusal records are written in their serde form.
    const recs: Doc[] = example("b6-records");
    expect(recs.map((r) => r.case)).toEqual(["gone", "gone"]);
    expect(recs.map((r) => r.origin)).toEqual(["entry", { stage: 1 }]);
  });

  test("Example 7: value ids, liveness, and the checked rows", () => {
    const F = flow(example("b5-flow"));
    const { sigma, readIds } = valueIds(F);
    const v = { v1: "entry/image", v2: "entry/level", v3: "entry/note", v4: "1/image", v5: "2/mask" };
    expect(table(sigma[0])).toEqual({ image: v.v1, level: v.v2, note: v.v3 });
    expect(table(sigma[1])).toEqual({ image: v.v4, level: v.v2, note: v.v3 });
    expect(table(sigma[2])).toEqual({ image: v.v4, level: v.v2, mask: v.v5, note: v.v3 });
    expect(sigma).toHaveLength(3);
    expect(readIds.map((s) => [...s].sort())).toEqual([[v.v1], [v.v2, v.v4].sort()]);
    const out = [...outIds(F.stages, F.accepts, F.yields).values()].map(valueIdText).sort();
    expect(out).toEqual([v.v3, v.v4, v.v5].sort());
    const last = (id: string) => Math.max(0, ...readIds.map((s, n) => (s.includes(id) ? n + 1 : 0)));
    expect([v.v1, v.v2, v.v4].map(last)).toEqual([1, 2, 2]);
    expect([v.v3, v.v5].map(last)).toEqual([0, 0]);

    const R2 = at(folded(F.stages, F.accepts), 2);
    const rows = example("b7-rows");
    const moved = row(rows.moved);
    const held = row(rows.held);
    expect(holdsReleasing(moved, R2, ["level"])).toBe(true);
    expect(verdicts(moved, R2).checks).toBe("fail");
    expect(verdicts(held, R2)).toEqual(HOLDS);
    expect(holdsReleasing(held, R2, ["level"])).toBe(false);
  });

  test("Example 7, an open output namespace: what it holds at the end is output", () => {
    const F = flow(example("b7-open-out"));
    expect(checkFlow(F).wellFormed).toBe(true);
    const { sigma, readIds } = valueIds(F);
    expect(table(sigma[1])).toEqual({
      "meta.host": "entry/meta.host",
      "meta.run_id": "entry/meta.run_id",
      state: "entry/state",
      summary: "1/summary",
    });
    // No stage reads meta.host: last(meta.host) is the entry.
    expect(readIds[0]?.sort()).toEqual(["entry/meta.run_id", "entry/state"]);
    // yields declares meta open, so the exit keeps it whole, host included.
    const R1 = at(folded(F.stages, F.accepts), 1);
    expect(leaves(exit(R1, F.yields))).toEqual(["state", "meta.run_id", "meta.host", "summary"]);
    // So meta.host is in out, and no release mode releases it early.
    const out = outIds(F.stages, F.accepts, F.yields);
    expect(table(new Map([...out].map(([p, id]) => [p, valueIdText(id)])))).toEqual(table(sigma[1]));
    // The leaves yields itself names leave meta.host out: the rule out replaces.
    expect(leaves(F.yields)).not.toContain("meta.host");
  });

  test("Example 8: scalar kinds, limits, and sig fit by inclusion", () => {
    const x = example("b8-scalars");
    const R = contract(x.contract);
    const changed = (f: (r: Doc) => void) => {
      const r = clone(x.row);
      f(r);
      return row(r);
    };
    const set = (k: string, v: unknown) =>
      changed((r) => {
        r[k] = v;
      });
    expect(verdicts(row(x.row), R)).toEqual(HOLDS);
    expect(verdicts(set("gain", { f64: 9 }), R)).toEqual({ variant: "pass", sig: "pass", checks: "fail" });
    expect(verdicts(set("gain", { f64: Number.POSITIVE_INFINITY }), R)).toEqual({
      variant: "pass",
      sig: "pass",
      checks: "fail",
    });
    expect(verdicts(set("name", { string: "gaussian_blur" }), R)).toEqual({
      variant: "pass",
      sig: "pass",
      checks: "fail",
    });
    // Length counts code points: 8 of 𝄞 are 16 UTF-16 units, and within max_len 8.
    expect(verdicts(set("name", { string: "𝄞".repeat(8) }), R)).toEqual(HOLDS);
    expect(verdicts(set("name", { string: "𝄞".repeat(9) }), R).checks).toBe("fail");
    expect(verdicts(set("gain", { i64: 1 }), R)).toEqual(FAILS);
    expect(verdicts(set("model", { ext: { type_name: "other" } }), R)).toEqual(FAILS);
    expect(verdicts(set("gain", "f64"), R)).toEqual({ variant: "pass", sig: "pass", checks: "unknown" });
    expect(verdicts(set("stats", { string: "x" }), R)).toEqual(FAILS);

    const oneSig = (sig: unknown) => contract({ columns: { x: { type: { sig } } } });
    const fit = (a: unknown, b: unknown) => fits(oneSig(a), oneSig(b)).length === 0;
    const gain = x.contract.columns.gain.type.sig;
    const s = x.sigs;
    expect(fit(s.narrow, gain)).toBe(true);
    expect(fit(gain, s.narrow)).toBe(false);
    expect(fit(s.unfenced, gain)).toBe(false);
    expect(fit(gain, s.wide)).toBe(true);
    expect(fit(s.unfenced, s.wide)).toBe(true);

    // NaN lies within no range: a limit refuses it without `finite`; a bare f64 holds it.
    const holdsNaN = (sig: unknown) => verdicts(row({ x: { f64: Number.NaN } }), oneSig(sig)).checks;
    expect(holdsNaN(s.unfenced)).toBe("fail");
    expect(holdsNaN({ f64: { min: Number.NEGATIVE_INFINITY, max: Number.POSITIVE_INFINITY } })).toBe("fail");
    expect(holdsNaN("f64")).toBe("pass");
    expect(verdicts(row({ x: { f64: Number.POSITIVE_INFINITY } }), oneSig({ f64: { min: 0 } })).checks).toBe("pass");
  });

  test("Example 9: meet, restriction and descriptions", () => {
    const x = example("b9-meet");
    const column = (c: unknown) => col(contract({ columns: { x: c } }), "x");
    const n = x.needs;
    const ab = columnMeet(column(n.a), column(n.b));
    expect(ab).not.toBeNull();
    if (!ab) return;
    expect(plain(one(ab)).columns).toEqual({
      x: { type: { sig: { f64: { min: 0, max: 4 } }, checks: [{ check: "finite" }] } },
    });
    expect(fits(one(ab), one(column(n.a)))).toEqual([]);
    expect(fits(one(ab), one(column(n.b)))).toEqual([]);
    expect(columnMeet(column(n.b), column(n.c))).toBeNull();
    expect(columnMeet(column(n.a), column(n.d))).toBeNull();

    const R = contract(x.contract);
    const r = row(x.row);
    expect(verdicts(r, R).variant).toBe("fail");
    expect([...restrict(r, R).keys()].sort()).toEqual(["gain", "image"]);
    expect(verdicts(restrict(r, R), R)).toEqual(HOLDS);

    const X = exact(r);
    expect(X && plain(X)).toEqual({
      columns: {
        image: { type: { sig: { tensor: { dkind: "float", dtype: "f32", shape: [3, 64, 64] } } } },
        gain: { type: { sig: "f64" } },
        host: { type: { sig: "string" } },
      },
    });
    expect(X && verdicts(r, X).sig).toBe("pass");
  });

  test("Example 10: renames, the identity and carry keep value ids", () => {
    const F = flow(example("b10-renames"));
    const states = folded(F.stages, F.accepts);
    const s0 = F.stages[0];
    expect(s0?.form === "open" && s0.op).toBeNull();
    expect(names(at(states, 1)).sort()).toEqual(["image", "level", "run_seed"]);
    expect(names(at(states, 3)).sort()).toEqual(["frame", "level", "level0", "run_seed"]);
    expect(exitFits(at(states, 3), F.yields)).toEqual([]);
    const { sigma } = valueIds(F);
    expect(table(sigma[3])).toEqual({
      frame: "entry/image",
      level: "entry/level",
      level0: "entry/level",
      run_seed: "entry/seed",
    });
  });

  test("Example 11: a list of records, its fit, and its exact type by join", () => {
    const x = example("b11-lists");
    const R = contract(x.contract);
    const W = contract(x.wider);
    const changed = (f: (l: Doc[]) => void) => {
      const r = clone(x.row);
      f(r.segments.list);
      return row(r);
    };
    const clean = (l: Doc[]) => delete l[1].row.note;
    expect(verdicts(row(x.row), R)).toEqual(FAILS);
    expect(verdicts(changed(clean), R)).toEqual(HOLDS);
    expect(
      verdicts(
        changed((l) => {
          clean(l);
          l.push(l[0], l[0]);
        }),
        R,
      ),
    ).toEqual({ variant: "pass", sig: "fail", checks: "fail" });
    expect(
      verdicts(
        changed((l) => {
          clean(l);
          l[0].row.score.f64 = 1.5;
        }),
        R,
      ),
    ).toEqual({ variant: "pass", sig: "pass", checks: "fail" });

    expect(fits(R, W)).toEqual([]);
    expect(fits(W, R)).not.toEqual([]);

    const X = exact(row(x.row));
    expect(X).not.toBeNull();
    if (!X) return;
    const seg = (plain(X).columns as Doc).segments.type.list;
    expect(seg.min_len).toBe(2);
    expect(seg.max_len).toBe(2);
    expect(seg.of.row.columns.note).toEqual({ occurs: "maybe", type: { sig: "string" } });
    expect(seg.of.row.columns.label).toEqual({ type: { sig: "string" } });
    expect(seg.of.row.undeclared).toBeUndefined();
    expect(verdicts(row(x.row), X).sig).toBe("pass");
  });

  test("Example 12: namespaces as scopes", () => {
    const F = flow(example("b12-flow"));
    const states = folded(F.stages, F.accepts);
    const { sigma, readIds } = valueIds(F);
    expect(table(sigma[2])).toEqual({
      "bundle.image": "1/bundle.image",
      "bundle.mask": "entry/bundle.mask",
      "bundle.score": "2/bundle.score",
      "meta.host": "entry/meta.host",
    });
    // bundle.mask is read by stages 1 and 2, held to the end, and released at the exit.
    expect(readIds[0]).toContain("entry/bundle.mask");
    expect(readIds[1]).toContain("entry/bundle.mask");
    expect(exitFits(at(states, 2), F.yields)).toEqual([]);

    // meta absent, and meta present and empty, both satisfy accepts.
    const bundle = {
      row: {
        image: { tensor: { dkind: "float", dtype: "f32", shape: [3, 4, 4] } },
        mask: { tensor: { dkind: "bool", dtype: "bool", shape: [4, 4] } },
      },
    };
    expect(verdicts(row({ bundle }), F.accepts)).toEqual(HOLDS);
    expect(verdicts(row({ bundle, meta: { row: {} } }), F.accepts)).toEqual(HOLDS);

    const txs = example("b12-refused");
    const atAccepts = (k: string) => cases(apply(transaction(txs[k]), F.accepts).records);
    expect(atAccepts("overlapping")).toEqual(["target_conflict:bundle"]);
    expect(atAccepts("into_maybe")).toEqual(["parent_weak:meta.note"]);

    // Op paths: two spellings of one select, a namespace it constructs, and op paths on both sides.
    const ops = example("b12-op-paths");
    const dotted = transaction(ops.dotted);
    expect(transaction(ops.nested)).toStrictEqual(dotted);
    const copied = apply(dotted, F.accepts);
    expect(copied.records).toEqual([]);
    const copy = col(copied.result, "copy");
    expect(copy.occurs).toBe("always");
    expect(plain(nsRow(copy.type))).toEqual({
      columns: {
        image: { type: { sig: { tensor: { dkind: "float", dtype: "f32", rank: 3 } } } },
        host: { occurs: "maybe", type: { sig: "string" } },
      },
    });
    expect(table(valueIds({ ...F, stages: [dotted] }).sigma[1])).toMatchObject({
      "copy.image": "entry/bundle.image",
      "copy.host": "entry/meta.host",
    });
    const fromOps = apply(transaction(ops.from_op_paths), F.accepts);
    expect(fromOps.records).toEqual([]);
    expect(fromOps.marks.find((m) => m.name === "bundle.image")?.mark).toBe("updated ← out.image");
    expect(atOps("overlapping_op_paths")).toEqual(["target_conflict:pair"]);
    function atOps(k: string) {
      return cases(apply(transaction(ops[k]), F.accepts).records);
    }
  });

  test("Contract overviews: what each chapter's opening example states", () => {
    // RowContract: closed, presence, limits and checks, namespace, list.
    const R = contract(example("c1-row-contract"));
    const good = {
      image: { tensor: { dkind: "float", dtype: "f32", shape: [3, 8, 8] } },
      gain: { f64: 2 },
      meta: { row: { run_id: { string: "r1" } } },
      boxes: { list: [{ tensor_data: { dkind: "float", dtype: "f32", shape: [4] } }] },
    };
    const v = (f: (r: Doc) => void) => {
      const r = clone(good);
      f(r);
      return verdicts(row(r), R);
    };
    expect(v(() => {})).toEqual(HOLDS); // note is Maybe: absent is fine
    // The introduction's row satisfies the contract at every depth.
    expect(verdicts(row(example("intro-row")), R)).toEqual(HOLDS);
    expect(
      v((r) => {
        r.extra = "unit";
      }).variant,
    ).toBe("fail"); // closed
    expect(
      v((r) => {
        r.gain = { f64: 9 };
      }),
    ).toEqual({ variant: "pass", sig: "pass", checks: "fail" });
    expect(
      v((r) => {
        r.boxes.list = Array(17).fill(r.boxes.list[0]);
      }).sig,
    ).toBe("fail");

    // RowProcessContract: a process may accept more (an optional column) than the op gives.
    const P = example("c2-row-process-contract");
    const op = { accepts: { columns: { image: P.accepts.columns.image } }, yields: P.yields };
    expect(fits(contract(op.accepts), contract(P.accepts))).toEqual([]);
    expect(fits(contract(P.yields), contract(op.yields))).toEqual([]);

    // RowTransactionContract: select, move, update, write; the rest carried.
    const T = transaction(example("c3-row-transaction-contract"));
    const R0 = contract({
      columns: {
        image: { type: { sig: { tensor: { dkind: "float", dtype: "f32", rank: 3 } } } },
        blur_sigma: { type: { sig: { f64: { min: 0.5, max: 3 } } } },
        label: { type: { sig: "string" } },
      },
    });
    const res = apply(T, R0);
    expect(res.records).toEqual([]);
    expect(names(res.result).sort()).toEqual(["blurred_at", "image", "label"]);
    // ③ take: blur_sigma is selected as s, and dropped.
    expect(T.form === "open" && [T.select.get("s")?.source.path, T.drop.map((d) => d.path)]).toEqual([
      "blur_sigma",
      ["blur_sigma"],
    ]);

    // RowProcessFlowContract: the fold, and the exit releasing what yields leaves out.
    const F = flow(example("c4-row-process-flow-contract"));
    const states = folded(F.stages, F.accepts);
    expect(names(at(states, 2)).sort()).toEqual(["image", "level", "mask"]);
    expect(exitFits(at(states, 2), F.yields)).toEqual([]);
  });
});
