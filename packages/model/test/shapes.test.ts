// Tensor shapes: axis sizes in a tensor sig, each fixed or `_` (any size).
// Reading and writing, satisfaction at each depth, fit, meet and join (and
// their lattice laws), exact contracts, the fold, and a measurement of how
// often a size is lost through a process whose contract doesn't name it.
import {
  type AxisSize,
  apply,
  axisFits,
  checkFlow,
  columnAt,
  columnMeet,
  exact,
  exitFits,
  fits,
  fold,
  processFits,
  type ReadError,
  readRowContract,
  readSig,
  type Sig,
  satisfies,
  sigDoc,
  sigFits,
  sigJoin,
  sigMeet,
  type TensorSig,
  typeDoc,
  verdicts,
} from "@fdl/model";
import { describe, expect, test } from "vitest";
import { col, contract, type Doc, example, flow, flowFile, row, transaction, y } from "./support.js";

/** A sig, read strictly. */
function sig(x: unknown): Sig {
  const errs: ReadError[] = [];
  const s = readSig(typeof x === "string" ? y(x) : x, "", errs);
  expect(errs).toEqual([]);
  expect(s).not.toBeNull();
  return s as Sig;
}

/** A float f32 tensor sig of `shape`. */
const t = (...shape: AxisSize[]): TensorSig => ({ variant: "tensor", dkind: "float", dtype: "f32", shape });

/** The paths of readSig's errors on `x`. */
function sigErrors(x: string): ReadError[] {
  const errs: ReadError[] = [];
  expect(readSig(y(x), "", errs)).toBeNull();
  return errs;
}

const HOLDS = { variant: "pass", sig: "pass", checks: "pass" };

/** `r ⊨ R` at each depth, for a one-column contract and a one-value row. */
function judge(want: Sig, value: string) {
  const R = contract({ columns: { x: { type: { sig: sigDoc(want) } } } });
  return verdicts(satisfies(row(`{x: ${value}}`), R));
}

describe("reading and writing", () => {
  test("rank_is_all_any: `rank: 3` and `shape: [_, _, _]` read to one sig, written as `rank: 3`", () => {
    const a = sig("{tensor: {dkind: float, dtype: f32, rank: 3}}");
    const b = sig("{tensor: {dkind: float, dtype: f32, shape: [_, _, _]}}");
    expect(a).toStrictEqual(b);
    expect(a).toStrictEqual(t("_", "_", "_"));
    expect(sigDoc(b)).toEqual({ tensor: { dkind: "float", dtype: "f32", rank: 3 } });
    expect(sigDoc(sig("{tensor_data: {dkind: float, dtype: f32, shape: []}}"))).toEqual({
      tensor_data: { dkind: "float", dtype: "f32", rank: 0 },
    });
  });

  test("shape_round_trips: doc_to_ir(ir_to_doc(x)) = x for a mixed shape", () => {
    const s = sig("{tensor_data: {dkind: uint, dtype: u8, shape: [_, 64, 3]}}");
    expect(sigDoc(s)).toEqual({ tensor_data: { dkind: "uint", dtype: "u8", shape: ["_", 64, 3] } });
    expect(sig(sigDoc(s))).toStrictEqual(s);
    expect(sig(sigDoc(t(0, "_")))).toStrictEqual(t(0, "_"));
  });

  test("read_refuses_rank_and_shape, read_refuses_neither", () => {
    expect(sigErrors("{tensor: {dkind: float, dtype: f32, rank: 2, shape: [_, _]}}").map((e) => e.path)).toEqual([
      "tensor",
    ]);
    expect(sigErrors("{tensor: {dkind: float, dtype: f32}}").map((e) => e.path)).toEqual(["tensor"]);
  });

  test("read_refuses_negative_axis, a fraction, and a shape that isn't a list", () => {
    expect(sigErrors("{tensor: {dkind: float, dtype: f32, shape: [3, -1, 2.5]}}").map((e) => e.path)).toEqual([
      "tensor.shape[1]",
      "tensor.shape[2]",
    ]);
    expect(sigErrors("{tensor: {dkind: float, dtype: f32, shape: 3}}").map((e) => e.path)).toEqual(["tensor.shape"]);
  });

  test("read_refuses_named_axis: a name is not yet an axis", () => {
    const errs = sigErrors("{tensor: {dkind: float, dtype: f32, shape: [3, h, w]}}");
    expect(errs.map((e) => e.path)).toEqual(["tensor.shape[1]", "tensor.shape[2]"]);
    expect(errs[0]?.message).toMatch(/named axes are not part of fdl yet/);
  });
});

describe("satisfaction", () => {
  test("shape_satisfies_fixed_axis: [3, 64, 64] against [3, _, _] holds at every depth", () => {
    expect(judge(t(3, "_", "_"), "{tensor: {dkind: float, dtype: f32, shape: [3, 64, 64]}}")).toEqual(HOLDS);
    expect(judge(t(3, 64, 64), "{tensor: {dkind: float, dtype: f32, shape: [3, 64, 64]}}")).toEqual(HOLDS);
  });

  test("shape_fails_at_sig_not_variant: [4, 64, 64] against [3, _, _], with the axis named", () => {
    const R = contract({ columns: { x: { type: { sig: sigDoc(t(3, "_", "_")) } } } });
    const f = satisfies(row("{x: {tensor: {dkind: float, dtype: f32, shape: [4, 64, 64]}}}"), R);
    expect(verdicts(f)).toEqual({ variant: "pass", sig: "fail", checks: "fail" });
    expect(f.map((x) => x.message)).toEqual([
      "sig is tensor{float, f32, [4, 64, 64]}; the contract wants tensor{float, f32, [3, _, _]}: axis 0 is 4, where 3 is wanted",
    ]);
  });

  test("shape_rank_mismatch_fails_at_sig: [3, 64] against [3, _, _]", () => {
    expect(judge(t(3, "_", "_"), "{tensor: {dkind: float, dtype: f32, shape: [3, 64]}}")).toEqual({
      variant: "pass",
      sig: "fail",
      checks: "fail",
    });
  });

  test("description_judged_without_value: sizes are metadata, so nothing is unknown", () => {
    // The descriptions above give no `value`; a value changes nothing.
    const withValue = "{tensor: {dkind: float, dtype: f32, shape: [4, 1, 1], value: [[[1]], [[2]], [[3]], [[4]]]}}";
    expect(judge(t(3, "_", "_"), withValue)).toEqual({ variant: "pass", sig: "fail", checks: "fail" });
    expect(judge(t(4, "_", "_"), withValue)).toEqual(HOLDS);
  });
});

describe("fit, meet and join", () => {
  test("axis_fit_by_inclusion", () => {
    expect(sigFits(t(3, "_", "_"), t("_", "_", "_"))).toBe(true);
    expect(sigFits(t("_", "_", "_"), t(3, "_", "_"))).toBe(false); // `_` promises no size
    expect(sigFits(t(3, "_", "_"), t(4, "_", "_"))).toBe(false);
    expect(sigFits(t(3, "_"), t(3, "_", "_"))).toBe(false); // rank is exact
    expect(sigFits(t(3, 64, 64), t(3, 64, 64))).toBe(true);
    expect(sigFits({ ...t(3), dtype: "f16" }, t(3))).toBe(false);
    expect(sigFits({ ...t(3), variant: "tensor_data" }, t(3))).toBe(false);
  });

  test("a fit problem names the axis", () => {
    const one = (s: Sig) => contract({ columns: { x: { type: { sig: sigDoc(s) } } } });
    expect(fits(one(t("_", "_", "_")), one(t(3, "_", "_"))).map((p) => p.message)).toEqual([
      "sig tensor{float, f32, rank 3} doesn't fit tensor{float, f32, [3, _, _]}: axis 0 is any size, where 3 is wanted",
    ]);
    // Not an axis: the general message.
    expect(fits(one(t(3, "_")), one(t(3, "_", "_")))[0]?.message).toMatch(/rank are exact/);
  });

  test("meet_axiswise", () => {
    expect(sigMeet(t(3, "_", "_"), t("_", 64, "_"))).toStrictEqual(t(3, 64, "_"));
    expect(sigMeet(t(3, "_", "_"), t(4, "_", "_"))).toBeNull();
    expect(sigMeet(t(3, "_", "_"), t(3, "_"))).toBeNull();
    expect(sigMeet(t(3), { ...t(3), dkind: "int" })).toBeNull();
  });

  test("join_axiswise: defined for tensors that differ only in sizes", () => {
    expect(sigJoin(t(3, 64, 64), t(3, 32, 32))).toStrictEqual(t(3, "_", "_"));
    expect(sigJoin(t(3, 64), t(3, 64, 64))).toBeNull();
    expect(sigJoin(t(3), { ...t(3), dtype: "f16" })).toBeNull();
  });

  test("lattice_laws_on_shapes", () => {
    const axes: AxisSize[] = ["_", 3, 4];
    const S: Sig[] = [t(), t(3), { ...t(3), dtype: "f16" }];
    for (const a of axes) for (const b of axes) S.push(t(a, b));
    const eq = (a: Sig | null, b: Sig | null) => JSON.stringify(a) === JSON.stringify(b);
    for (const a of S) {
      expect(sigMeet(a, a)).toStrictEqual(a);
      expect(sigJoin(a, a)).toStrictEqual(a);
      for (const b of S) {
        const m = sigMeet(a, b);
        const j = sigJoin(a, b);
        expect(eq(m, sigMeet(b, a))).toBe(true);
        expect(eq(j, sigJoin(b, a))).toBe(true);
        if (m) {
          expect(sigFits(m, a) && sigFits(m, b)).toBe(true);
          expect(sigFits(a, b)).toBe(eq(m, a));
        } else expect(sigFits(a, b)).toBe(false);
        if (j) expect(sigFits(a, j) && sigFits(b, j)).toBe(true);
        // The meet is the weakest below both, the join the strongest above both.
        for (const c of S) {
          if (sigFits(c, a) && sigFits(c, b)) expect(m !== null && sigFits(c, m)).toBe(true);
          if (j && sigFits(a, c) && sigFits(b, c)) expect(sigFits(j, c)).toBe(true);
          const mab = m && sigMeet(m, c);
          const bc = sigMeet(b, c);
          const abc = bc && sigMeet(a, bc);
          expect(eq(mab, abc)).toBe(true);
          const jab = j && sigJoin(j, c);
          const jbc = sigJoin(b, c);
          const jabc = jbc && sigJoin(a, jbc);
          if (jab && jabc) expect(eq(jab, jabc)).toBe(true);
        }
      }
    }
  });
});

describe("descriptions", () => {
  test("exact_pins_sizes", () => {
    const d = row("{image: {tensor: {dkind: float, dtype: f32, shape: [3, 64, 64]}}}");
    const X = exact(d);
    expect(X && typeDoc(col(X, "image").type)).toEqual({
      sig: { tensor: { dkind: "float", dtype: "f32", shape: [3, 64, 64] } },
    });
    expect(X && verdicts(satisfies(d, X)).sig).toBe("pass");
  });

  test("exact_of_ragged_list_joins", () => {
    const m = (n: number) => `{tensor: {dkind: bool, dtype: bool, shape: [${n}, ${n}]}}`;
    const of = (r: string) => {
      const X = exact(row(r));
      const c = X && col(X, "masks").type;
      return c?.kind === "list" ? typeDoc(c.of) : null;
    };
    expect(of(`{masks: {list: [${m(64)}, ${m(32)}]}}`)).toEqual({
      sig: { tensor: { dkind: "bool", dtype: "bool", rank: 2 } },
    });
    expect(of(`{masks: {list: [${m(64)}, ${m(64)}]}}`)).toEqual({
      sig: { tensor: { dkind: "bool", dtype: "bool", shape: [64, 64] } },
    });
  });
});

/** A one-column sig doc of a float f32 tensor of `shape`. */
const td = (...shape: AxisSize[]) => ({ type: { sig: sigDoc(t(...shape)) } });

describe("soundness, on a two-stage flow", () => {
  /** accepts image, then an unrelated stage, then `reader` reads image. */
  const twoStage = (image: AxisSize[], writeImage: AxisSize[] | null, need: AxisSize[]) =>
    flow({
      accepts: { columns: { image: td(...image), n: { type: { sig: "u64" } } } },
      stages: [
        writeImage
          ? {
              select: { x: "image" },
              update: { image: "y" },
              op: { accepts: { columns: { x: td(...image) } }, yields: { columns: { y: td(...writeImage) } } },
            }
          : {
              select: { n: "n" },
              update: { n: "m" },
              op: {
                accepts: { columns: { n: { type: { sig: "u64" } } } },
                yields: { columns: { m: { type: { sig: "u64" } } } },
              },
            },
        {
          select: { x: "image" },
          write: { out: "y" },
          op: { accepts: { columns: { x: td(...need) } }, yields: { columns: { y: td(10) } } },
        },
      ],
    });
  const refused = (F: ReturnType<typeof flow>) => {
    const f = fold(F.stages, F.accepts);
    return f.refused ? f.refused.records.map((r) => `${f.refused?.stage}:${r.case}:${r.column}`) : [];
  };

  test("fold_carries_fixed_axis", () => {
    const F = twoStage([3, "_", "_"], null, [3, "_", "_"]);
    expect(refused(F)).toEqual([]);
  });

  test("stage_refused_on_unpromised_axis", () => {
    const F = twoStage([3, "_", "_"], ["_", "_", "_"], [3, "_", "_"]);
    expect(refused(F)).toEqual(["2:wrong_type:image"]);
    const f = fold(F.stages, F.accepts);
    expect(f.refused?.records[0]?.message).toMatch(/axis 0 is any size, where 3 is wanted/);
  });

  test("strengthen_narrows_input_axis: the meet is Strengthen's edit, and every stage still applies", () => {
    const F = twoStage(["_", "_", "_"], null, [3, "_", "_"]);
    expect(refused(F)).toEqual(["2:wrong_type:image"]);
    const need = col(F.stages[1]?.form === "open" ? (F.stages[1].op?.accepts ?? null) : null, "x");
    const edit = columnMeet(col(F.accepts, "image"), need);
    expect(edit && typeDoc(edit.type)).toEqual(td(3, "_", "_").type);
    const narrowed = {
      ...F,
      accepts: { ...F.accepts, columns: new Map(F.accepts.columns).set("image", edit as never) },
    };
    expect(refused(narrowed)).toEqual([]);
  });

  test("strengthen_refused_without_meet", () => {
    const F = twoStage([4, "_", "_"], null, [3, "_", "_"]);
    expect(refused(F)).toEqual(["2:wrong_type:image"]);
    expect(
      columnMeet(col(F.accepts, "image"), {
        occurs: "always",
        type: { kind: "leaf", sig: t(3, "_", "_"), checks: [] },
      }),
    ).toBeNull();
  });

  test("exit_refused_on_axis", () => {
    const R = contract({ columns: { y: td("_", "_", "_") } });
    const Y = contract({ columns: { y: td(3, "_", "_") } });
    expect(exitFits(R, Y).map((p) => p.message)).toEqual([
      "sig tensor{float, f32, rank 3} doesn't fit tensor{float, f32, [3, _, _]}: axis 0 is any size, where 3 is wanted",
    ]);
  });

  test("generic_process_does_not_fit_fixed_yield: the documented cost", () => {
    const P = {
      accepts: contract({ columns: { x: td("_", "_", "_") } }),
      yields: contract({ columns: { y: td("_", "_", "_") } }),
    };
    const op = {
      accepts: contract({ columns: { x: td(3, "_", "_") } }),
      yields: contract({ columns: { y: td(3, "_", "_") } }),
    };
    expect(processFits(P, op).map((p) => p.path)).toEqual(["y"]);
    // A process that names the size fits.
    const named = { ...P, yields: op.yields };
    expect(processFits(named, op)).toEqual([]);
  });

  test("the apply of one transaction keeps a carried column's sizes", () => {
    const R = contract({ columns: { image: td(3, 64, 64), n: { type: { sig: "u64" } } } });
    const T = transaction({ drop: ["n"], op: {} });
    const res = apply(T, R);
    expect(res.result && typeDoc(col(res.result, "image").type)).toEqual(td(3, 64, 64).type);
  });
});

describe("Example 13: tensor shapes", () => {
  const x = example("b13-shapes");
  const R = contract(x.contract);
  const r = row(x.row);
  const s = (k: string) => sig(x.sigs[k]);

  test("the row satisfies the contract; each change, at each depth", () => {
    expect(verdicts(satisfies(r, R))).toEqual(HOLDS);
    const change = (f: (d: Doc) => void) => {
      const d = structuredClone(x.row);
      f(d);
      return verdicts(satisfies(row(d), R));
    };
    const SIG_FAILS = { variant: "pass", sig: "fail", checks: "fail" };
    expect(change((d) => (d.image.tensor.shape = [4, 64, 64]))).toEqual(SIG_FAILS);
    expect(change((d) => (d.image.tensor.shape = [3, 64]))).toEqual(SIG_FAILS);
    expect(change((d) => (d.mask.tensor.shape = [32, 32]))).toEqual(HOLDS);
    expect(change((d) => (d.mask.tensor.shape = [64, 64, 1]))).toEqual(SIG_FAILS);
  });

  test("sig fit, meet and join among the sigs", () => {
    expect(sigFits(s("rgb"), s("any3"))).toBe(true);
    expect(sigFits(s("any3"), s("rgb"))).toBe(false);
    expect(sigFits(s("rgba"), s("rgb"))).toBe(false);
    expect(sigMeet(s("rgb"), s("square"))).toStrictEqual(t(3, 64, 64));
    expect(sigMeet(s("rgb"), s("rgba"))).toBeNull();
    expect(sigJoin(s("rgb"), s("rgba"))).toStrictEqual(s("any3"));
    expect(sigJoin(s("rgb"), s("square"))).toStrictEqual(s("any3"));
  });

  test("the flow is well formed; a generic classify process doesn't fit its op", () => {
    const F = flow(x.flow);
    expect(checkFlow(F).wellFormed).toBe(true);
    const classify = F.stages[1];
    if (classify?.form !== "open" || !classify.op) throw new Error("stage 2 is an open transaction with an op");
    const generic = {
      accepts: contract({ columns: { x: td("_", "_", "_") } }),
      yields: contract({ columns: { y: td("_") } }),
    };
    expect(processFits(generic, classify.op).map((p) => p.path)).toEqual(["y"]);
    // The exact contract of the row pins every size.
    const X = exact(r);
    expect(X && typeDoc(col(X, "mask").type)).toEqual({
      sig: { tensor: { dkind: "bool", dtype: "bool", shape: [64, 64] } },
    });
  });
});

// ── measurement: how often B's gap bites ─────────────────────────────────────
//
// Each flow is annotated with the sizes that are true of it: on `accepts` and
// `yields` (`pin`), with every op left generic (rank only, as library
// processes are written). Then:
// - fixed:    the fixed axes of the annotated `yields`;
// - reached:  those the fold carries to the exit, with every op generic;
// - restated: the fixed axes that had to be written on an op's `yields` (so
//   its process must name the size) before the flow is well formed;
// - named:    places only a name (Option C) or an expression (D) could state,
//   judged by hand: a size shared by two columns, or carried through an op.
// The example flows' own contracts are unchanged: the annotation is applied
// here.

type Pin = readonly [path: string, shape: readonly AxisSize[]];

interface Measured {
  readonly flow: Doc;
  /** Sizes true of the flow's signature. */
  readonly pin: readonly Pin[];
  /** Sizes an op's process would have to name, for the flow to be well formed. */
  readonly restate: readonly Pin[];
  readonly expect: { readonly fixed: number; readonly reached: number; readonly restated: number };
  /** Hand count: places only a name or an expression could state. */
  readonly named: number;
}

/**
 * The column document at `path`: `accepts.a.b` or `stages[i].op.yields.a`;
 * the first name after `accepts` or `yields` is a column, each later one a
 * column of the namespace before it.
 */
function columnDoc(F: Doc, path: string): Doc {
  const segs = path.split(".");
  let cur: Doc = F;
  let inRow = false;
  for (const s of segs) {
    const m = /^(\w+)\[(\d+)\]$/.exec(s);
    if (m) cur = cur[m[1] as string][Number(m[2])];
    else if (!inRow && (s === "accepts" || s === "yields")) {
      cur = cur[s];
      inRow = true;
    } else if (inRow) cur = cur.columns ? cur.columns[s] : cur.type.row.columns[s];
    else cur = cur[s];
  }
  if (!cur?.type?.sig) throw new Error(`no leaf column at ${path}`);
  return cur;
}

function pinAll(F: Doc, pins: readonly Pin[]): void {
  for (const [path, shape] of pins) {
    const c = columnDoc(F, path);
    const v = Object.keys(c.type.sig)[0] as string;
    const body = c.type.sig[v];
    expect(body.rank ?? body.shape.length, path).toBe(shape.length);
    delete body.rank;
    body.shape = [...shape];
  }
}

const fixedAxes = (pins: readonly Pin[]) => pins.reduce((n, [, shape]) => n + shape.filter((a) => a !== "_").length, 0);

function measure(m: Measured) {
  const F0 = structuredClone(m.flow);
  pinAll(F0, m.pin);
  const generic = flow(F0);
  const yieldsPins = m.pin.filter(([p]) => p.startsWith("yields."));
  const fixed = fixedAxes(yieldsPins);
  // Fold as far as the stages apply: a refused stage loses every size downstream.
  const f = fold(generic.stages, generic.accepts);
  let reached = 0;
  if (!f.refused) {
    const last = f.states[f.states.length - 1];
    for (const [p, shape] of yieldsPins) {
      const c = last && columnAt(last, p.slice("yields.".length));
      const s = c?.type.kind === "leaf" ? c.type.sig : null;
      shape.forEach((a, i) => {
        if (a !== "_" && s && "shape" in s && axisFits(s.shape[i] as AxisSize, a)) reached++;
      });
    }
  }
  const F1 = structuredClone(F0);
  pinAll(F1, m.restate);
  const restatedFlow = flow(F1);
  return { fixed, reached, restated: fixedAxes(m.restate), wellFormed: checkFlow(restatedFlow).wellFormed };
}

const f32 = (shape: string) => `{type: {sig: {tensor: {dkind: float, dtype: f32, ${shape}}}}}`;

const MEASURED: Record<string, Measured> = {
  // No tensors.
  "counter-source-sink": {
    flow: flowFile("counter-source-sink.yaml"),
    pin: [],
    restate: [],
    expect: { fixed: 0, reached: 0, restated: 0 },
    named: 0,
  },
  // The grid is a run parameter: no fixed size is true of the flow. E and H
  // share the grid (1), each update keeps it (2), and yields has accepts' (1).
  "fdtd-leapfrog": {
    flow: flowFile("fdtd-leapfrog.yaml"),
    pin: [],
    restate: [],
    expect: { fixed: 0, reached: 0, restated: 0 },
    named: 4,
  },
  // The same flow for one grid, 64³, fixed (as a template setting would):
  // every update must restate it.
  "fdtd-leapfrog (a 64³ grid)": {
    flow: flowFile("fdtd-leapfrog.yaml"),
    pin: [
      ["accepts.fields.E", [64, 64, 64]],
      ["accepts.fields.H", [64, 64, 64]],
      ["yields.fields.E", [64, 64, 64]],
      ["yields.fields.H", [64, 64, 64]],
    ],
    restate: [
      ["stages[0].op.yields.h", [64, 64, 64]],
      ["stages[1].op.yields.e", [64, 64, 64]],
    ],
    expect: { fixed: 6, reached: 0, restated: 6 },
    named: 0, // counted above
  },
  // Channels last, 3 of them (`channel_axis: -1`); stats per channel. h and w
  // pass through upload and normalize (2); x's channels are mean's and std's (1).
  "image-normalize": {
    flow: flowFile("image-normalize.yaml"),
    pin: [
      ["accepts.image", ["_", "_", 3]],
      ["accepts.stats.mean", [3]],
      ["accepts.stats.std", [3]],
      ["yields.input", ["_", "_", 3]],
    ],
    restate: [
      ["stages[0].op.yields.x", ["_", "_", 3]],
      ["stages[1].op.yields.x", ["_", "_", 3]],
    ],
    expect: { fixed: 1, reached: 0, restated: 2 },
    named: 3,
  },
  // No fixed size; the advance keeps the state's shape (1).
  "namespace-meta": {
    flow: flowFile("namespace-meta.yaml"),
    pin: [],
    restate: [],
    expect: { fixed: 0, reached: 0, restated: 0 },
    named: 1,
  },
  // No fixed size; scale keeps x's shape (1).
  "optional-scale": {
    flow: flowFile("optional-scale.yaml"),
    pin: [],
    restate: [],
    expect: { fixed: 0, reached: 0, restated: 0 },
    named: 1,
  },
  // Use case 1, a fixed dimension: a 3-channel image normalized by a generic
  // process, then classified. The classifier names its sizes; normalize must
  // restate 3, or the classify stage is refused (so nothing reaches the exit).
  // Normalize keeps h, w (1).
  "use case 1: a fixed dimension": {
    flow: y(`
accepts: {columns: {image: ${f32("rank: 3")}}}
yields: {columns: {image: ${f32("rank: 3")}, logits: ${f32("shape: [10]")}}}
stages:
  - {select: {x: image}, update: {image: y}, op: {process: normalize, accepts: {columns: {x: ${f32("rank: 3")}}}, yields: {columns: {y: ${f32("rank: 3")}}}}}
  - {select: {x: image}, write: {logits: y}, op: {process: classify, accepts: {columns: {x: ${f32("shape: [3, _, _]")}}}, yields: {columns: {y: ${f32("shape: [10]")}}}}}
`),
    pin: [
      ["accepts.image", [3, "_", "_"]],
      ["yields.image", [3, "_", "_"]],
    ],
    restate: [["stages[0].op.yields.y", [3, "_", "_"]]],
    expect: { fixed: 1, reached: 0, restated: 1 },
    named: 1,
  },
  // Use case 2, a dimension shared across columns: image [3, h, w] and mask
  // [h, w], masked by a process keeping the image's shape. Sharing h and w
  // (1) and keeping them (1) need names; the 3 needs a restatement.
  "use case 2: a shared dimension": {
    flow: y(`
accepts:
  columns:
    image: ${f32("rank: 3")}
    mask: {type: {sig: {tensor: {dkind: bool, dtype: bool, rank: 2}}}}
yields: {columns: {masked: ${f32("rank: 3")}}}
stages:
  - select: {x: image, m: mask}
    drop: [image, mask]
    write: {masked: y}
    op:
      process: apply_mask
      accepts: {columns: {x: ${f32("rank: 3")}, m: {type: {sig: {tensor: {dkind: bool, dtype: bool, rank: 2}}}}}}
      yields: {columns: {y: ${f32("rank: 3")}}}
`),
    pin: [
      ["accepts.image", [3, "_", "_"]],
      ["yields.masked", [3, "_", "_"]],
    ],
    restate: [["stages[0].op.yields.y", [3, "_", "_"]]],
    expect: { fixed: 1, reached: 0, restated: 1 },
    named: 2,
  },
  // Use case 3, a relation: patchify [b, c, h, w] into [b, h * w, c], c = 3.
  // b carried (a name, 1), h * w (an expression, 1), c moved from axis 1 to
  // axis 2 (a name, 1); the 3 needs a restatement.
  "use case 3: a relation": {
    flow: y(`
accepts: {columns: {image: ${f32("rank: 4")}}}
yields: {columns: {tokens: ${f32("rank: 3")}}}
stages:
  - {select: {x: image}, drop: [image], write: {tokens: y}, op: {process: patchify, accepts: {columns: {x: ${f32("rank: 4")}}}, yields: {columns: {y: ${f32("rank: 3")}}}}}
`),
    pin: [
      ["accepts.image", ["_", 3, "_", "_"]],
      ["yields.tokens", ["_", "_", 3]],
    ],
    restate: [["stages[0].op.yields.y", ["_", "_", 3]]],
    expect: { fixed: 1, reached: 0, restated: 1 },
    named: 3,
  },
  // Use case 4 is a template setting: see @fdl/templates' tests.
};

describe("measurement: sizes through generic processes", () => {
  test.each(Object.keys(MEASURED))("%s", (name) => {
    const m = MEASURED[name] as Measured;
    const got = measure(m);
    expect(got.wellFormed).toBe(true);
    expect({ fixed: got.fixed, reached: got.reached, restated: got.restated }).toEqual(m.expect);
  });

  test("totals", () => {
    const all = Object.values(MEASURED);
    const sum = (f: (m: Measured) => number) => all.reduce((n, m) => n + f(m), 0);
    expect({
      fixed: sum((m) => m.expect.fixed),
      reached: sum((m) => m.expect.reached),
      restated: sum((m) => m.expect.restated),
      named: sum((m) => m.named),
    }).toEqual({ fixed: 10, reached: 0, restated: 11, named: 15 });
  });
});

test("an unread rank and shape together are refused in a whole contract too", () => {
  const errs: ReadError[] = [];
  readRowContract(y(`columns: {x: ${f32("rank: 1, shape: [1]")}}`), "", errs);
  expect(errs.map((e) => e.path)).toEqual(["columns.x.type.sig.tensor"]);
});
