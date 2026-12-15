// The model's rules, case by case: reading, satisfaction, fit, meet and join,
// transactions and paths.
import {
  type ApplyResult,
  apply,
  type Column,
  columnJoin,
  columnMeet,
  DTYPE_KINDS,
  DTYPES,
  exact,
  fits,
  fold,
  type ReadError,
  type RowContract,
  readRow,
  readRowContract,
  readTransaction,
  rowContractDoc,
  rowJoin,
  satisfies,
  transactionDoc,
  valueIds,
  valueIdText,
  verdicts,
  wellFormed,
} from "@fdl/model";
import { parseYaml } from "@fdl/yaml";
import { describe, expect, test } from "vitest";
import {
  col,
  errorPaths,
  flow as flowOf,
  names,
  nsRow,
  one,
  contract as rc,
  row,
  transaction as tx,
  y,
} from "./support.js";

const cases = (res: ApplyResult) => res.records.map((r) => `${r.case}:${r.column}`).sort();

const STATE = `
columns:
  E: {type: {sig: {tensor: {dkind: float, dtype: f32, rank: 3}}}}
  H: {type: {sig: {tensor: {dkind: float, dtype: f32, rank: 3}}}}
  dt:
    type:
      sig: f64
      checks: [{check: in_range, config: {lo: 0, hi: 0.5}}]
  scale: {occurs: maybe, type: {sig: {tensor_data: {dkind: float, dtype: f32, rank: 1}}}}
  meta:
    type:
      row:
        undeclared: allow
        columns:
          run_id: {type: {sig: string}}
`;

describe("reading", () => {
  test("the row contract form, and its defaults", () => {
    const R = rc(STATE);
    expect(R.undeclared).toBe("deny");
    expect(col(R, "E").occurs).toBe("always");
    expect(col(R, "scale").occurs).toBe("maybe");
    expect(nsRow(col(R, "meta").type).undeclared).toBe("allow");
    const dt = col(R, "dt").type;
    expect(dt.kind === "leaf" && dt.checks[0]?.check).toBe("in_range");
    expect(rowContractDoc(R).columns).toMatchObject({
      scale: { occurs: "maybe", type: { sig: { tensor_data: { dkind: "float", dtype: "f32", rank: 1 } } } },
    });
  });

  test("refusals are collected, not first-only", () => {
    const errs: ReadError[] = [];
    const R = readRowContract(
      y(`
columns:
  a: {type: {sig: {tensor: {dkind: float, dtype: f32, rank: 3}}, row: {columns: {}}}}
  b: {}
  c: {type: {sig: {blob: {}}}}
  d: {occurs: sometimes, type: {sig: unit}}
  e: {presence: maybe, type: {sig: unit}}
bogus: 1
`),
      "",
      errs,
    );
    expect(R).toBeNull();
    const paths = errs.map((e) => e.path);
    for (const p of [
      "columns.a.type",
      "columns.b",
      "columns.c.type.sig.blob",
      "columns.d.occurs",
      "columns.e.presence",
      "bogus",
    ]) {
      expect(paths).toContain(p);
    }
  });

  test("columns may be omitted: {} is the empty closed row; a duplicate key is the YAML reader's refusal", () => {
    expect(errorPaths(readRowContract, {})).toEqual([]);
    expect(rowContractDoc(rc("{}"))).toEqual({ columns: {} });
    expect(() => parseYaml("columns:\n  a: {type: {sig: unit}}\n  a: {type: {sig: unit}}\n")).toThrow();
  });

  test("project stands alone, with carry; op is optional on the open form", () => {
    expect(errorPaths(readTransaction, { project: { a: "a" }, drop: ["b"] })).toHaveLength(1);
    expect(errorPaths(readTransaction, { select: { a: "a" }, carry: true })).toEqual(["carry"]);
    const id = tx("{drop: [seed]}");
    expect(id.form === "open" && id.op).toBeNull();
    expect(cases(apply(id, rc(FLOW_ROW)))).toEqual([]);
    expect(transactionDoc(id)).toEqual({ drop: ["seed"] });
  });

  test("bound names: snake_case segments joined by ::", () => {
    expect(errorPaths(readTransaction, { op: { process: "vision::denoise::nl_means" } })).toEqual([]);
    expect(
      errorPaths(readRowContract, {
        columns: { x: { type: { sig: "f64", checks: [{ check: "stats::in_range", config: { lo: 0 } }] } } },
      }),
    ).toEqual([]);
    expect(errorPaths(readTransaction, { op: { process: "Vision.Denoise" } }, "a")).toEqual(["a.op.process"]);
    expect(errorPaths(readTransaction, { op: { process: "vision::" } }, "b")).toEqual(["b.op.process"]);
    expect(
      errorPaths(readRowContract, { columns: { x: { type: { sig: "f64", checks: [{ check: "in-range" }] } } } }, "c"),
    ).toEqual(["c.columns.x.type.checks[0].check"]);
  });
});

describe("satisfies", () => {
  test("a good row passes at every depth", () => {
    const f = satisfies(
      row(`
E: {tensor: {dkind: float, dtype: f32, shape: [4, 4, 4]}}
H: {tensor: {dkind: float, dtype: f32, shape: [4, 4, 4]}}
dt: {f64: 0.1}
meta: {row: {run_id: string, extra: unit}}
`),
      rc(STATE),
    );
    expect(f).toEqual([]);
    expect(verdicts(f)).toEqual({ variant: "pass", sig: "pass", checks: "pass" });
  });

  test("depths are cumulative", () => {
    const f = satisfies(
      row(`
E: {tensor: {dkind: float, dtype: f64, shape: [4, 4, 4]}}
H: {tensor: {dkind: float, dtype: f32, shape: [4, 4, 4]}}
dt: {f64: 0.9}
meta: {row: {run_id: string}}
`),
      rc(STATE),
    );
    expect(f.map((x) => x.depth).sort()).toEqual(["checks", "sig"]);
    expect(verdicts(f)).toEqual({ variant: "pass", sig: "fail", checks: "fail" });
  });

  test("missing, undeclared, kind mismatch, unbound and unknown checks", () => {
    const R = rc(`
columns:
  a: {type: {sig: f64, checks: [{check: no_such}]}}
  b: {type: {sig: f64, checks: [{check: finite}]}}
  c: {type: {sig: unit}}
  n: {type: {row: {columns: {}}}}
`);
    const f = satisfies(row("{a: {f64: 1}, b: f64, n: unit, z: unit}"), R);
    const by = (p: string) => f.filter((x) => x.path === p).map((x) => `${x.depth}/${x.outcome}`);
    expect(by("c")).toEqual(["structure/fail"]);
    expect(by("z")).toEqual(["structure/fail"]);
    expect(by("n")).toEqual(["variant/fail"]);
    expect(by("a · no_such")).toEqual(["checks/fail"]);
    expect(by("b · finite")).toEqual(["checks/unknown"]);
  });

  test("checks: finite sees .nan and .inf; in_range checks its config", () => {
    const R = rc(`
columns:
  x: {type: {sig: {tensor_data: {dkind: float, dtype: f32, rank: 1}}, checks: [{check: finite}, {check: in_range, config: {lo: 0, wide: 1}}]}}
`);
    const f = satisfies(row("x: {tensor_data: {dkind: float, dtype: f32, shape: [3], value: [1, .nan, .inf]}}"), R);
    expect(f).toHaveLength(2);
    expect(f[0]?.message).toMatch(/not finite/);
    expect(f[1]?.message).toMatch(/unknown config wide/);
  });
});

describe("fits", () => {
  test("the row fit rules", () => {
    const P = rc(STATE);
    expect(fits(P, P)).toEqual([]);
    const fewer = rc(`
columns:
  E: {type: {sig: {tensor: {dkind: float, dtype: f32, rank: 3}}}}
  scale: {occurs: maybe, type: {sig: {tensor_data: {dkind: float, dtype: f32, rank: 1}}}}
  dt: {occurs: maybe, type: {sig: f64}}
  extra: {occurs: maybe, type: {sig: unit}}
  meta: {type: {row: {undeclared: allow, columns: {}}}}
`);
    // P has H (the other denies it): refused. dt required in P, optional in
    // the other: fine. extra: optional there, P closed without it: fine.
    expect(fits(P, fewer).map((x) => x.path)).toEqual(["H"]);
    // The other way: P requires H and dt; fewer lacks H, and has dt only
    // optional; P is closed without extra; P.meta requires run_id.
    expect(
      fits(fewer, P)
        .map((x) => x.path)
        .sort(),
    ).toEqual(["H", "dt", "extra", "meta.run_id"]);
  });

  test("an open provider must declare every consumer name (no probing)", () => {
    const open = rc("{undeclared: allow, columns: {a: {type: {sig: unit}}}}");
    const wantsB = rc("{undeclared: allow, columns: {a: {type: {sig: unit}}, b: {occurs: maybe, type: {sig: unit}}}}");
    expect(fits(open, wantsB).map((x) => x.path)).toEqual(["b"]);
    const closed = rc("{columns: {a: {type: {sig: unit}}}}");
    expect(fits(closed, wantsB)).toEqual([]);
    expect(fits(open, closed).map((x) => x.path)).toEqual(["(root)"]);
  });
});

const T1 = `
select: {e: E, h: H, dt: dt}
update: {E: e, H: h}
op:
  accepts:
    columns:
      e:  {type: {sig: {tensor: {dkind: float, dtype: f32, rank: 3}}}}
      h:  {type: {sig: {tensor: {dkind: float, dtype: f32, rank: 3}}}}
      dt: {type: {sig: f64}}
  yields:
    columns:
      e:  {type: {sig: {tensor: {dkind: float, dtype: f32, rank: 3}}}}
      h:  {type: {sig: {tensor: {dkind: float, dtype: f32, rank: 3}}}}
`;
const FLOW_ROW = `
columns:
  E: {type: {sig: {tensor: {dkind: float, dtype: f32, rank: 3}}}}
  H: {type: {sig: {tensor: {dkind: float, dtype: f32, rank: 3}}}}
  dt: {type: {sig: f64}}
  seed: {type: {sig: u64}}
`;

describe("apply", () => {
  test("a leapfrog transaction updates E and H, and carries the rest", () => {
    const res = apply(tx(T1), rc(FLOW_ROW));
    expect(res.records).toEqual([]);
    expect(names(res.result)).toEqual(["E", "H", "dt", "seed"]);
    const m = Object.fromEntries(res.marks.map((x) => [x.name, x.mark + (x.read ? " (read)" : "")]));
    expect(m).toEqual({ E: "updated ← e (read)", H: "updated ← h (read)", dt: "carried (read)", seed: "carried" });
  });

  test("every refusal case at once: new, weak input, wrong type, conflicts, undeclared targets", () => {
    const R = rc(`
columns:
  a: {occurs: maybe, type: {sig: f64}}
  b: {type: {sig: i64}}
  c: {type: {sig: unit}}
`);
    const T = tx(`
select: {x: a, y: b, z: missing}
drop: [ghost, c]
write: {c: x}
update: {nope: x}
op:
  accepts:
    columns:
      x: {type: {sig: f64}}
      y: {type: {sig: f64}}
      z: {type: {sig: unit}}
  yields:
    columns:
      x: {type: {sig: f64}}
`);
    const res = apply(T, R);
    expect(res.result).toBeNull();
    expect(cases(res)).toEqual([
      "drop_undeclared:ghost",
      "new:missing",
      "target_conflict:c",
      "update_undeclared:nope",
      "weak_input:a",
      "write_declared:c",
      "wrong_type:b",
    ]);
  });

  test("well-formedness: op names, target conflicts and closed op rows", () => {
    const T = tx(`
select: {x: a, q: b}
write: {n: nothere}
update: {a: x, b: x}
drop: [b]
op:
  accepts: {undeclared: allow, columns: {x: {type: {sig: unit}}, y: {type: {sig: unit}}}}
  yields: {columns: {x: {type: {sig: unit}}}}
`);
    expect(
      wellFormed(T)
        .map((r) => `${r.case}:${r.column}`)
        .sort(),
    ).toEqual(["op_mismatch:n", "op_mismatch:q", "op_mismatch:y", "open_row:op.accepts", "target_conflict:b"]);
  });

  test("a write makes a new column with op.yields's contract", () => {
    const T = tx(`
select: {e: E}
write: {energy?: u?}
op:
  accepts: {columns: {e: {type: {sig: {tensor: {dkind: float, dtype: f32, rank: 3}}}}}}
  yields: {columns: {u: {occurs: maybe, type: {sig: {tensor_data: {dkind: float, dtype: f64, rank: 1}}}}}}
`);
    const res = apply(T, rc(FLOW_ROW));
    expect(res.records).toEqual([]);
    expect(col(res.result, "energy").occurs).toBe("maybe");
  });

  test("project keeps, renames and drops the rest", () => {
    const res = apply(tx("project: {E: E, field_h: H}"), rc(FLOW_ROW));
    expect(res.records).toEqual([]);
    expect(names(res.result)).toEqual(["E", "field_h"]);
    const m = Object.fromEntries(res.marks.map((x) => [x.name, x.mark]));
    expect(m).toEqual({
      dt: "dropped (not projected)",
      seed: "dropped (not projected)",
      E: "kept",
      field_h: "renamed from H",
    });
    expect(cases(apply(tx("project: {E: nope}"), rc(FLOW_ROW)))).toEqual(["new:E"]);
  });

  test("an absent op is the identity on what it selects (rename, duplicate)", () => {
    const R = rc(FLOW_ROW);
    const rename = apply(tx("{select: {v: seed}, drop: [seed], write: {s: v}}"), R);
    expect(rename.records).toEqual([]);
    expect(names(rename.result).sort()).toEqual(["E", "H", "dt", "s"]);
    expect(col(rename.result, "s")).toEqual(col(R, "seed"));
    const dup = apply(tx("{select: {v: dt}, write: {dt2: v}}"), R);
    expect(names(dup.result).sort()).toEqual(["E", "H", "dt", "dt2", "seed"]);
    // It yields only what it selects.
    expect(cases(apply(tx("{select: {v: dt}, write: {x: w}}"), R))).toEqual(["op_mismatch:x"]);
  });

  test("project with carry renames and keeps the rest", () => {
    const R = rc(FLOW_ROW);
    const res = apply(tx("{project: {s: seed}, carry: true}"), R);
    expect(res.records).toEqual([]);
    expect(names(res.result).sort()).toEqual(["E", "H", "dt", "s"]);
    const swap = apply(tx("{project: {E: H, H: E}, carry: true}"), R);
    expect(swap.records).toEqual([]);
    expect(names(swap.result).sort()).toEqual(["E", "H", "dt", "seed"]);
    // A name it writes may not replace a carried column.
    expect(cases(apply(tx("{project: {dt: seed}, carry: true}"), R))).toEqual(["target_conflict:dt"]);
  });

  test("an open row state is refused (a flow's rows are closed)", () => {
    expect(cases(apply(tx("{op: {}}"), rc("{undeclared: allow, columns: {}}")))).toEqual(["open_row:R"]);
  });
});

describe("scalar kinds", () => {
  const sigFits = (a: string, b: string) => {
    const one = (sig: string) => rc(`{columns: {x: {type: {sig: ${sig}}}}}`);
    return fits(one(a), one(b)).length === 0;
  };

  test("limits fit by inclusion", () => {
    expect(sigFits("{f64: {min: 0, max: 4}}", "{f64: {min: -10, max: 10}}")).toBe(true);
    expect(sigFits("{f64: {max: 10}}", "{f64: {max: 4}}")).toBe(false);
    expect(sigFits("f64", "{f64: {finite: true}}")).toBe(false);
    expect(sigFits("{f64: {finite: true}}", "f64")).toBe(true);
    expect(sigFits("{string: {max_len: 8}}", "{string: {max_len: 64}}")).toBe(true);
    expect(sigFits("u64", "i64")).toBe(false);
    expect(sigFits("{ext: {type_name: weights}}", "{ext: {type_name: weights}}")).toBe(true);
    expect(sigFits("{ext: {type_name: weights}}", "{ext: {type_name: other}}")).toBe(false);
  });

  test("a bare tag and an empty body are one sig; bad limits are refused", () => {
    expect(rowContractDoc(rc("{columns: {x: {type: {sig: {u64: {}}}}}}")).columns).toEqual({
      x: { type: { sig: "u64" } },
    });
    const paths = errorPaths(
      readRowContract,
      "{columns: {a: {type: {sig: {f64: {min: 5, max: 1}}}}, b: {type: {sig: {u64: {min: -1}}}}, c: {type: {sig: {bool: {max: 1}}}}}}",
    );
    expect(paths.sort()).toEqual([
      "columns.a.type.sig.f64",
      "columns.b.type.sig.u64.min",
      "columns.c.type.sig.bool.max",
    ]);
  });

  test("kind at variant, limits at checks", () => {
    const R = rc(
      "{columns: {g: {type: {sig: {f64: {min: 0, max: 4}}}}, w: {type: {sig: {ext: {type_name: weights}}}}}}",
    );
    const v = (r: string) => verdicts(satisfies(readRow(y(r), "", []) ?? new Map(), R));
    expect(v("{g: {f64: 2}, w: {ext: {type_name: weights}}}")).toEqual({
      variant: "pass",
      sig: "pass",
      checks: "pass",
    });
    expect(v("{g: {f64: 9}, w: {ext: {type_name: weights}}}")).toEqual({
      variant: "pass",
      sig: "pass",
      checks: "fail",
    });
    expect(v("{g: {i64: 2}, w: {ext: {type_name: weights}}}")).toEqual({
      variant: "fail",
      sig: "fail",
      checks: "fail",
    });
    expect(v("{g: {f64: 2}, w: {ext: {type_name: other}}}")).toEqual({ variant: "fail", sig: "fail", checks: "fail" });
    expect(v("{g: f64, w: {ext: {type_name: weights}}}")).toEqual({ variant: "pass", sig: "pass", checks: "unknown" });
  });
});

describe("meet and join", () => {
  const column = (c: string) => col(rc(`{columns: {x: ${c}}}`), "x");
  const doc = (c: Column | null) => (c ? rowContractDoc(one(c)).columns : null);

  test("meet: the weakest column that fits both", () => {
    const meet = (a: string, b: string) => doc(columnMeet(column(a), column(b)));
    expect(
      meet("{occurs: maybe, type: {sig: {f64: {min: 0, max: 10}}}}", "{type: {sig: {f64: {min: -5, max: 4}}}}"),
    ).toEqual({ x: { type: { sig: { f64: { min: 0, max: 4 } } } } });
    expect(
      meet(
        "{type: {sig: f64, checks: [{check: finite}]}}",
        "{type: {sig: f64, checks: [{check: finite}, {check: in_range, config: {lo: 0}}]}}",
      ),
    ).toEqual({ x: { type: { sig: "f64", checks: [{ check: "finite" }, { check: "in_range", config: { lo: 0 } }] } } });
    expect(meet("{type: {sig: {f64: {max: 1}}}}", "{type: {sig: {f64: {min: 2}}}}")).toBeNull();
    expect(meet("{type: {sig: u64}}", "{type: {sig: i64}}")).toBeNull();
    expect(
      meet(
        "{type: {sig: {tensor: {dkind: float, dtype: f32, rank: 3}}}}",
        "{type: {sig: {tensor: {dkind: float, dtype: f16, rank: 3}}}}",
      ),
    ).toBeNull();
    // It fits both sides.
    const a = column("{occurs: maybe, type: {sig: {string: {max_len: 64}}}}");
    const b = column("{type: {sig: {string: {min_len: 1}}}}");
    const m = columnMeet(a, b);
    expect(m).not.toBeNull();
    if (!m) return;
    expect(fits(one(m), one(a))).toEqual([]);
    expect(fits(one(m), one(b))).toEqual([]);
  });

  test("join: the strongest column both fit", () => {
    const a = column("{type: {sig: {f64: {min: 0, max: 4, finite: true}}, checks: [{check: finite}]}}");
    const b = column(
      "{occurs: maybe, type: {sig: {f64: {min: 6, max: 9}}, checks: [{check: finite}, {check: in_range, config: {lo: 0}}]}}",
    );
    const j = columnJoin(a, b);
    expect(doc(j)).toEqual({
      x: { occurs: "maybe", type: { sig: { f64: { min: 0, max: 9 } }, checks: [{ check: "finite" }] } },
    });
    if (!j) return;
    expect(fits(one(a), one(j))).toEqual([]);
    expect(fits(one(b), one(j))).toEqual([]);
    expect(columnJoin(column("{type: {sig: u64}}"), column("{type: {sig: f64}}"))).toBeNull();
    const l1 = column("{type: {list: {of: {sig: f64}, max_len: 3}}}");
    const l2 = column("{type: {list: {of: {sig: f64}, min_len: 1, max_len: 8}}}");
    expect(doc(columnJoin(l1, l2))).toEqual({ x: { type: { list: { of: { sig: "f64" }, max_len: 8 } } } });
    expect(doc(columnMeet(l1, l2))).toEqual({ x: { type: { list: { of: { sig: "f64" }, min_len: 1, max_len: 3 } } } });
  });

  test("row join: a column one side declares is kept, as Maybe, when the other side is closed", () => {
    const join = (a: string, b: string) => {
      const J = rowJoin(rc(a), rc(b));
      return J && rowContractDoc(J);
    };
    const maybeB = { occurs: "maybe", type: { sig: "string" } };
    // Closed and open: the closed side's rows never hold b.
    expect(
      join(
        "{columns: {a: {type: {sig: f64}}}}",
        "{undeclared: allow, columns: {a: {type: {sig: f64}}, b: {type: {sig: string}}}}",
      ),
    ).toEqual({
      undeclared: "allow",
      columns: { a: { type: { sig: "f64" } }, b: maybeB },
    });
    // Open and closed: the open side's rows may hold anything at b.
    expect(
      join(
        "{undeclared: allow, columns: {a: {type: {sig: f64}}}}",
        "{columns: {a: {type: {sig: f64}}, b: {type: {sig: string}}}}",
      ),
    ).toEqual({
      undeclared: "allow",
      columns: { a: { type: { sig: "f64" } } },
    });
    // Both closed: every column; both open: only the common ones.
    expect(join("{columns: {a: {type: {sig: f64}}}}", "{columns: {b: {type: {sig: string}}}}")).toEqual({
      columns: { a: { occurs: "maybe", type: { sig: "f64" } }, b: maybeB },
    });
    expect(
      join(
        "{undeclared: allow, columns: {a: {type: {sig: f64}}}}",
        "{undeclared: allow, columns: {b: {type: {sig: string}}}}",
      ),
    ).toEqual({
      undeclared: "allow",
      columns: {},
    });
  });

  test("row join is the least upper bound, across every pair of a family of small contracts", () => {
    // Columns a and b, each absent, or Always or Maybe with one of two sigs; open or closed.
    const choices = [null, "f64", "{f64: {min: 0, max: 1}}"].flatMap((s) =>
      s === null ? [null] : [`{type: {sig: ${s}}}`, `{occurs: maybe, type: {sig: ${s}}}`],
    );
    const family: RowContract[] = [];
    for (const undeclared of ["allow", "deny"])
      for (const a of choices)
        for (const b of choices) {
          const cols = [a && `a: ${a}`, b && `b: ${b}`].filter(Boolean).join(", ");
          family.push(rc(`{undeclared: ${undeclared}, columns: {${cols}}}`));
        }
    const le = (x: RowContract, z: RowContract) => fits(x, z).length === 0;
    for (const R1 of family)
      for (const R2 of family) {
        const J = rowJoin(R1, R2);
        expect(J).not.toBeNull();
        if (!J) continue;
        expect(le(R1, J) && le(R2, J)).toBe(true);
        for (const U of family) {
          if (le(R1, U) && le(R2, U)) expect(le(J, U), `${JSON.stringify(rowContractDoc(U))}`).toBe(true);
        }
      }
  });
});

test("descriptions: a row satisfies its exact contract to sig", () => {
  const d = row(
    "{image: {tensor: {dkind: float, dtype: f32, shape: [3, 64, 64]}}, gain: f64, meta: {row: {run_id: string}}}",
  );
  const X = exact(d);
  expect(X).not.toBeNull();
  if (!X) return;
  expect(rowContractDoc(X)).toEqual({
    columns: {
      image: { type: { sig: { tensor: { dkind: "float", dtype: "f32", shape: [3, 64, 64] } } } },
      gain: { type: { sig: "f64" } },
      meta: { type: { row: { columns: { run_id: { type: { sig: "string" } } } } } },
    },
  });
  expect(verdicts(satisfies(d, X)).sig).toBe("pass");
  // Closed at every level: an extra name anywhere fails.
  const wider = row(
    "{image: {tensor: {dkind: float, dtype: f32, shape: [3]}}, gain: f64, meta: {row: {run_id: string, host: string}}}",
  );
  expect(verdicts(satisfies(wider, X)).variant).toBe("fail");
});

const NS_ROW = `
columns:
  cfg:
    type:
      row:
        undeclared: allow
        columns:
          gain: {type: {sig: f64}}
  b:
    type:
      row:
        columns:
          x: {type: {sig: f64}}
          y: {type: {sig: i64}}
  seed: {type: {sig: u64}}
`;

describe("paths", () => {
  test("an edit inside an open namespace is parent_open", () => {
    const R = rc(NS_ROW);
    const f64 = "{yields: {columns: {v: {type: {sig: f64}}}}}";
    expect(cases(apply(tx(`{write: {cfg.extra: v}, op: ${f64}}`), R))).toEqual(["parent_open:cfg.extra"]);
    expect(cases(apply(tx(`{update: {cfg.gain: v}, op: ${f64}}`), R))).toEqual(["parent_open:cfg.gain"]);
    expect(cases(apply(tx("{drop: [cfg.gain]}"), R))).toEqual(["parent_open:cfg.gain"]);
    // At the root, the open namespace is the row itself, and the message says so.
    const open = rc("{undeclared: allow, columns: {seed: {type: {sig: u64}}}}");
    const root = apply(tx("{drop: [seed]}"), open).records.filter((r) => r.case === "parent_open");
    expect(root.map((r) => [r.case, r.column, r.message, r.fix])).toEqual([
      [
        "parent_open",
        "seed",
        "drop seed in the row, which is open: it may already hold the name undeclared",
        "close the row",
      ],
    ]);
    const written = apply(tx(`{write: {extra: v}, op: ${f64}}`), open).records;
    expect(written.filter((r) => r.case === "parent_open").map((r) => r.message)).toEqual([
      "write extra in the row, which is open: it may already hold the name undeclared",
    ]);
    // Inside a closed namespace the same edits apply; the namespace itself may be edited whole.
    const ok = apply(tx(`{write: {b.z: v}, drop: [b.y], op: ${f64}}`), R);
    expect(ok.records).toEqual([]);
    expect(names(nsRow(col(ok.result, "b").type))).toEqual(["x", "z"]);
    expect(cases(apply(tx("{drop: [cfg]}"), R))).toEqual([]);
    // Dropping a namespace's last leaf leaves it present.
    const last = apply(tx("{drop: [b.x, b.y]}"), R);
    expect(last.records).toEqual([]);
    expect(nsRow(col(last.result, "b").type).columns.size).toBe(0);
    // A write under a leaf, or under an undeclared namespace, has no parent.
    expect(cases(apply(tx(`{write: {seed.z: v}, op: ${f64}}`), R))).toEqual(["parent_weak:seed.z"]);
    expect(cases(apply(tx(`{write: {nope.z: v}, op: ${f64}}`), R))).toEqual(["parent_weak:nope.z"]);
  });

  test("a nested project out path creates its namespace", () => {
    const R = rc(NS_ROW);
    const res = apply(tx("{project: {out.s: seed, out.x: b.x}}"), R);
    expect(res.records).toEqual([]);
    expect(res.result && rowContractDoc(res.result)).toEqual({
      columns: { out: { type: { row: { columns: { s: { type: { sig: "u64" } }, x: { type: { sig: "f64" } } } } } } },
    });
    // Out paths may not overlap; reads may.
    expect(cases(apply(tx("{project: {o: b, o.x: b.x}}"), R))).toEqual(["target_conflict:o"]);
    expect(cases(apply(tx("{project: {o: b, p: b.x}}"), R))).toEqual([]);
  });

  test("project with carry keeps what it neither reads nor names", () => {
    const R = rc(NS_ROW);
    // b.x moves to top-level x; b stays, with y; cfg and seed are carried.
    const res = apply(tx("{project: {x: b.x}, carry: true}"), R);
    expect(res.records).toEqual([]);
    expect(names(res.result).sort()).toEqual(["b", "cfg", "seed", "x"]);
    expect(names(nsRow(col(res.result, "b").type))).toEqual(["y"]);
    // An out path inside a carried namespace writes into it.
    const into = apply(tx("{project: {b.s: seed}, carry: true}"), R);
    expect(into.records).toEqual([]);
    expect(names(nsRow(col(into.result, "b").type))).toEqual(["x", "y", "s"]);
    expect(into.result?.columns.has("seed")).toBe(false);
    // An out path may not replace a carried path, at any depth.
    expect(cases(apply(tx("{project: {b: seed}, carry: true}"), R))).toEqual(["target_conflict:b"]);
    expect(cases(apply(tx("{project: {b.y: seed}, carry: true}"), R))).toEqual(["target_conflict:b.y"]);
    expect(cases(apply(tx("{project: {seed.z: b.x}, carry: true}"), R))).toEqual(["target_conflict:seed.z"]);
  });

  test("an edit inside a namespace that may be absent is parent_weak", () => {
    // n may be absent: an edit inside it could leave n = {x}, without y.
    const R = rc(`
columns:
  a: {type: {sig: f64}}
  n:
    occurs: maybe
    type:
      row:
        columns:
          x: {type: {sig: f64}}
          y: {type: {sig: f64}}
          m: {type: {row: {columns: {k: {type: {sig: f64}}}}}}
  s:
    type:
      row:
        columns:
          w: {occurs: maybe, type: {sig: f64}}
          t: {occurs: maybe, type: {row: {columns: {k: {type: {sig: f64}}}}}}
`);
    const f64 = "{accepts: {columns: {v: {type: {sig: f64}}}}, yields: {columns: {v: {type: {sig: f64}}}}}";
    expect(cases(apply(tx(`{select: {v: a}, update: {n.x: v}, op: ${f64}}`), R))).toEqual(["parent_weak:n.x"]);
    expect(cases(apply(tx(`{select: {v: a}, update: {n.m.k: v}, op: ${f64}}`), R))).toEqual(["parent_weak:n.m.k"]);
    expect(cases(apply(tx(`{select: {v: a}, update: {s.t.k: v}, op: ${f64}}`), R))).toEqual(["parent_weak:s.t.k"]);
    expect(cases(apply(tx("{project: {n.z: a}, carry: true}"), R))).toEqual(["parent_weak:n.z"]);
    expect(cases(apply(tx("{project: {n.m.z: a}, carry: true}"), R))).toEqual(["parent_weak:n.m.z"]);
    // Still fine: n updated whole, a Maybe leaf under an Always namespace, and
    // a project whose namespace is built fresh (without carry) or moved away.
    const whole =
      "{accepts: {columns: {v: {occurs: maybe, type: {sig: f64}}}}, yields: {columns: {v: {type: {sig: f64}}}}}";
    expect(cases(apply(tx(`{select: {v?: s.w?}, update: {s.w: v}, op: ${whole}}`), R))).toEqual([]);
    expect(cases(apply(tx("{select: {v?: n?}, update: {n?: v?}}"), R))).toEqual([]);
    expect(cases(apply(tx("{project: {n.z: a}}"), R))).toEqual([]);
    expect(cases(apply(tx("{project: {o?: n?, n.z: a}, carry: true}"), R))).toEqual([]);
  });

  test("a column name is a Name; op paths and outer paths are paths", () => {
    expect(errorPaths(readRowContract, "{columns: {a.b: {type: {sig: f64}}}}")).toEqual(["columns.a.b"]);
    expect(errorPaths(readRow, "{a.b: f64}")).toEqual(["a.b"]);
    expect(errorPaths(readTransaction, "{select: {h.k: b.x}, write: {b.z: h.k}}")).toEqual([]);
    expect(errorPaths(readTransaction, "{select: {h..k: b.x}, write: {b.z: h..k}, drop: [b..y]}").sort()).toEqual([
      "drop[0]",
      "select.h..k",
      "write.b.z",
    ]);
    // A namespace selected whole is a namespace column in the identity's row.
    const R = rc(NS_ROW);
    const dup = apply(tx("{select: {v: b}, write: {c: v}}"), R);
    expect(dup.records).toEqual([]);
    expect(col(dup.result, "c")).toEqual(col(R, "b"));
  });

  test("a column inside a Maybe namespace reads as Maybe", () => {
    const R = rc("{columns: {meta: {occurs: maybe, type: {row: {columns: {host: {type: {sig: string}}}}}}}}");
    const need = "{accepts: {columns: {h: {type: {sig: string}}}}}";
    const may = "{accepts: {columns: {h: {occurs: maybe, type: {sig: string}}}}}";
    expect(cases(apply(tx(`{select: {h: meta?.host}, op: ${need}}`), R))).toEqual(["weak_input:meta.host"]);
    expect(cases(apply(tx(`{select: {h?: meta?.host}, op: ${may}}`), R))).toEqual([]);
    expect(col(apply(tx("{project: {h?: meta?.host}}"), R).result, "h").occurs).toBe("maybe");
  });
});

const MARKS_ROW = `
columns:
  note: {occurs: maybe, type: {sig: string}}
  seed: {type: {sig: u64}}
  meta:
    occurs: maybe
    type:
      row:
        columns:
          host: {type: {sig: string}}
          tag: {occurs: maybe, type: {sig: string}}
  cfg: {type: {row: {columns: {k: {occurs: maybe, type: {sig: f64}}}}}}
`;

describe("marks", () => {
  test("a link may end in ?; the path is keyed and judged unmarked, and written with its marks", () => {
    const T = tx("{select: {n?: meta?.tag?, s: seed}, drop: [meta?.tag?]}");
    if (T.form !== "open") throw new Error("expected an open transaction");
    expect([...T.select.keys()]).toEqual(["n", "s"]);
    expect(T.select.get("n")).toEqual({
      target: { path: "n", links: [{ name: "n", maybe: true }] },
      source: {
        path: "meta.tag",
        links: [
          { name: "meta", maybe: true },
          { name: "tag", maybe: true },
        ],
      },
    });
    expect(T.drop.map((d) => d.path)).toEqual(["meta.tag"]);
    const doc = transactionDoc(T);
    expect(doc).toEqual({ select: { "n?": "meta?.tag?", s: "seed" }, drop: ["meta?.tag?"] });
    expect(tx(doc)).toStrictEqual(T);
    const P = tx("{project: {out.h?: meta?.host}}");
    expect(transactionDoc(P)).toEqual({ project: { "out.h?": "meta?.host" } });
  });

  test("? is reserved in a Name; marks stand only where a path takes them", () => {
    expect(errorPaths(readRowContract, "{columns: {a?: {type: {sig: f64}}}}")).toEqual(["columns.a?"]);
    expect(errorPaths(readRow, "{a?: f64}")).toEqual(["a?"]);
    const refused = (doc: string) => errorPaths(readTransaction, doc);
    expect(refused("{select: {a: b??}}")).toEqual(["select.a"]);
    expect(refused("{select: {a: '?'}}")).toEqual(["select.a"]);
    expect(refused("{select: {a?.b: c}}")).toEqual(["select.a?.b"]);
    expect(refused("{select: {n: a, n?: b}}")).toEqual(["select.n?"]);
    expect(refused("{drop: [a, a?]}")).toEqual(["drop[1]"]);
    expect(refused("{write: {a?: x?}, update: {b.c?: y.z?}}")).toEqual([]);
    expect(refused("{write: {a??: x}}")).toEqual(["write.a??"]);
    expect(refused("{project: {a?.b: c}}")).toEqual(["project.a?.b"]);
    expect(refused("{project: {a.b?: c?.d?}}")).toEqual([]);
  });

  const R = rc(MARKS_ROW);
  const at = (doc: string) => cases(apply(tx(doc), R));
  const need = (occurs: "always" | "maybe") => `{accepts: {columns: {h: {occurs: ${occurs}, type: {sig: string}}}}}`;

  test("a ? is required on every Maybe link of a select, on both sides", () => {
    // The identity: the op row holds what select builds.
    expect(at("{select: {n?: note?}}")).toEqual([]);
    expect(at("{select: {n: note}}")).toEqual(["unmarked:n", "unmarked:note"]);
    expect(at("{select: {n?: note}}")).toEqual(["unmarked:note"]);
    expect(at("{select: {n: note?}}")).toEqual(["unmarked:n"]);
    // A column is only as present as its namespaces: each Maybe link needs its own mark.
    expect(at("{select: {t?: meta.tag}}")).toEqual(["unmarked:meta.tag", "unmarked:meta.tag"]);
    expect(at("{select: {t?: meta?.tag}}")).toEqual(["unmarked:meta.tag"]);
    expect(at("{select: {t?: meta?.tag?}}")).toEqual([]);
    expect(at("{select: {h?: meta?.host}}")).toEqual([]);
    expect(at("{select: {h: meta?.host}}")).toEqual(["unmarked:h"]);
    const r = apply(tx("{select: {t?: meta.tag}}"), R).records[0];
    expect([r?.message, r?.fix]).toEqual([
      "select t? ← meta.tag: meta may be absent, and isn't marked",
      "write meta?.tag?",
    ]);
    // Tolerated on an Always link.
    expect(at("{select: {s?: seed?, k?: cfg?.k?}}")).toEqual([]);
    // An op that accepts the column as Maybe: the op row's column is Maybe.
    expect(at(`{select: {h?: note?}, op: ${need("maybe")}}`)).toEqual([]);
    expect(at(`{select: {h: note}, op: ${need("maybe")}}`)).toEqual(["unmarked:h", "unmarked:note"]);
    // A required read of a Maybe column is WeakInput, which stands for its own
    // missing marks; a Maybe namespace above it still needs one.
    expect(at(`{select: {h: note}, op: ${need("always")}}`)).toEqual(["weak_input:note"]);
    expect(at(`{select: {h: meta.host}, op: ${need("always")}}`)).toEqual([
      "unmarked:meta.host",
      "weak_input:meta.host",
    ]);
    // No mark makes a missing column present.
    expect(at("{select: {x?: nope?}}")).toEqual(["new:nope"]);
  });

  test("a drop's links are marked by R, and a mark doesn't make an undeclared drop sound", () => {
    expect(at("{drop: [note]}")).toEqual(["unmarked:note"]);
    expect(at("{drop: [note?, meta?.tag?, cfg.k?]}")).toEqual([]);
    expect(at("{drop: [meta.tag]}")).toEqual(["unmarked:meta.tag", "unmarked:meta.tag"]);
    expect(at("{drop: [cfg?]}")).toEqual([]);
    expect(at("{drop: [ghost?]}")).toEqual(["drop_undeclared:ghost"]);
  });

  test("a project's source is marked by R; its out path's last link by the column it makes", () => {
    expect(at("{project: {n: note}}")).toEqual(["unmarked:n", "unmarked:note"]);
    expect(at("{project: {n?: note}}")).toEqual(["unmarked:note"]);
    expect(at("{project: {n?: note?}}")).toEqual([]);
    const res = apply(tx("{project: {o.h?: meta?.host, o.s: seed}}"), R);
    expect(res.records).toEqual([]);
    expect(res.result && rowContractDoc(res.result)).toEqual({
      columns: {
        o: {
          type: {
            row: { columns: { h: { occurs: "maybe", type: { sig: "string" } }, s: { type: { sig: "u64" } } } },
          },
        },
      },
    });
    expect(at("{project: {note?: note?}, carry: true}")).toEqual([]);
    expect(at("{project: {note: note}, carry: true}")).toEqual(["unmarked:note", "unmarked:note"]);
  });
});

describe("op paths", () => {
  const R = rc(MARKS_ROW);
  const f64 = "{type: {sig: f64}}";
  const str = "{type: {sig: string}}";
  const maybeStr = "{occurs: maybe, type: {sig: string}}";

  test("an out path's map is dotted or nested; both read the same, and the writer writes dotted", () => {
    const dotted = tx("{select: {x.a: seed, x.b?: note?}}");
    const nested = tx("{select: {x: {a: seed, b?: note?}}}");
    expect(nested).toStrictEqual(dotted);
    expect(transactionDoc(nested)).toEqual({ select: { "x.a": "seed", "x.b?": "note?" } });
    expect(tx("{project: {o: {p: {q?: note?}}, s: seed}}")).toStrictEqual(tx("{project: {o.p.q?: note?, s: seed}}"));
    const refused = (doc: string) => errorPaths(readTransaction, doc);
    // A namespace an out path constructs is Always: its key takes no ?.
    expect(refused("{select: {x?: {a: seed}}}")).toEqual(["select.x?"]);
    expect(refused("{select: {x.y?.a: seed}}")).toEqual(["select.x.y?.a"]);
    expect(refused("{select: {x: {a: seed}, x.a: note}}")).toEqual(["select.x.a"]);
    expect(refused("{select: {x: 3}}")).toEqual(["select.x"]);
    expect(refused("{select: {x: {}}}")).toEqual(["select.x"]);
    expect(refused("{project: {x: {a: [b]}}}")).toEqual(["project.x.a"]);
    // A write or update source is an op path, unmarked.
    expect(refused("{update: {seed: out.y}}")).toEqual([]);
  });

  test("the row select builds has op.accepts' shape: nested op paths construct namespaces, Always and closed", () => {
    const accepts = (cols: string) => `{accepts: {columns: {x: {occurs: maybe, type: {row: {columns: ${cols}}}}}}}`;
    const both = accepts(`{a: {type: {sig: u64}}, b: ${maybeStr}}`);
    expect(at(`{select: {x.a: seed, x.b?: note?}, op: ${both}}`)).toEqual([]);
    expect(at(`{select: {x: {a: seed, b?: note?}}, op: ${both}}`)).toEqual([]);
    // Every path op.accepts declares is fed; every op path is declared there.
    expect(at(`{select: {x.a: seed}, op: ${both}}`)).toEqual(["op_mismatch:x.b"]);
    expect(at(`{select: {x.a: seed, x.b?: note?, x.c: seed}, op: ${both}}`)).toEqual(["op_mismatch:x.c"]);
    expect(at(`{select: {x.a.z: seed, x.b?: note?}, op: ${both}}`)).toEqual(["op_mismatch:x.a.z"]);
    // Op paths don't overlap: each is one column of the op row.
    expect(at(`{select: {x: cfg, x.a: seed}, op: ${both}}`)).toContain("target_conflict:x");
    // Each op path is judged as an op name was: fit, and marks on its side.
    expect(at(`{select: {x.a: seed, x.b: note}, op: ${both}}`)).toEqual(["unmarked:note", "unmarked:x.b"]);
    const needB = accepts(`{a: {type: {sig: u64}}, b: ${str}}`);
    expect(at(`{select: {x.a: seed, x.b: note}, op: ${needB}}`)).toEqual(["weak_input:note"]);
  });

  test("write and update read op paths out of op.yields", () => {
    const op = `{yields: {columns: {out: {type: {row: {columns: {y: ${f64}, z: ${str}}}}}}}}`;
    const res = apply(tx(`{update: {seed: out.y}, write: {label: out.z}, op: ${op}}`), R);
    expect(res.records).toEqual([]);
    expect(col(res.result, "seed")).toEqual({
      occurs: "always",
      type: { kind: "leaf", sig: { variant: "f64" }, checks: [] },
    });
    expect(col(res.result, "label").type).toEqual({ kind: "leaf", sig: { variant: "string" }, checks: [] });
    expect(at(`{write: {w: out.q}, op: ${op}}`)).toEqual(["op_mismatch:w"]);
    // An output inside a Maybe namespace of op.yields is read as Maybe.
    const maybeOut = `{yields: {columns: {out: {occurs: maybe, type: {row: {columns: {y: ${f64}}}}}}}}`;
    expect(col(apply(tx(`{write: {w?: out?.y}, op: ${maybeOut}}`), R).result, "w").occurs).toBe("maybe");
    expect(at(`{write: {w: out}, op: ${op}}`)).toEqual([]);
  });

  test("the identity yields the row select builds, and keeps ids through it", () => {
    // A constructed namespace, written whole.
    const T = tx("{select: {pair.s: seed, pair.h?: meta?.host}, write: {copy: pair}}");
    const res = apply(T, R);
    expect(res.records).toEqual([]);
    expect(rowContractDoc(nsRow(col(res.result, "copy").type))).toEqual({
      columns: { s: { type: { sig: "u64" } }, h: { occurs: "maybe", type: { sig: "string" } } },
    });
    expect(col(res.result, "copy").occurs).toBe("always");
    const ids = valueIds([T], R).sigma[1];
    expect(ids && valueIdText(ids.get("copy.s") ?? { birth: 0, name: "" })).toBe("entry/seed");
    expect(ids && valueIdText(ids.get("copy.h") ?? { birth: 0, name: "" })).toBe("entry/meta.host");
    // A path inside a namespace selected whole.
    const inner = tx("{select: {m?: meta?}, write: {h?: m?.host}}");
    const r2 = apply(inner, R);
    expect(r2.records).toEqual([]);
    expect(valueIds([inner], R).sigma[1]?.get("h")).toEqual({ birth: "entry", name: "meta.host" });
    // What select doesn't build, the identity can't yield.
    expect(at("{select: {m?: meta?}, write: {h?: m?.nope}}")).toEqual(["op_mismatch:h"]);
    expect(at("{select: {m?: meta?}, write: {h: q}}")).toEqual(["op_mismatch:h"]);
  });

  const at = (doc: string) => cases(apply(tx(doc), R));
});

describe("take", () => {
  // `take: {k: v}` is `select: {k: v}, drop: [v]`: shorthand, expanded by the
  // reader. The value read has no take, and the writer writes select and drop.
  const R = rc(FLOW_ROW);
  const M = rc(MARKS_ROW);
  const same = (taken: string, written: string, at = R) => {
    const T = tx(taken);
    const U = tx(written);
    expect(T).toStrictEqual(U);
    expect(apply(T, at)).toEqual(apply(U, at));
    expect(transactionDoc(T)).toEqual(transactionDoc(U));
    expect(transactionDoc(T)).not.toHaveProperty("take");
    return T;
  };
  const f64Op = `{accepts: {columns: {e: {type: {sig: {tensor: {dkind: float, dtype: f32, rank: 3}}}}, dt: {type: {sig: f64}}}},
    yields: {columns: {f: {type: {sig: {tensor: {dkind: float, dtype: f32, rank: 3}}}}}}}`;
  const refused = (doc: string) => errorPaths(readTransaction, doc);

  test("take is a select and a drop of the same path: one value, one result, one written form", () => {
    // The identity: a rename.
    const rename = same("{take: {v: seed}, write: {s: v}}", "{select: {v: seed}, drop: [seed], write: {s: v}}");
    expect(transactionDoc(rename)).toEqual({ select: { v: "seed" }, drop: ["seed"], write: { s: "v" } });
    // Beside select and drop: select's entries, then take's; drop's paths, then take's.
    const T = same(
      `{select: {dt: dt}, take: {e: E}, drop: [seed], write: {F: f}, op: ${f64Op}}`,
      `{select: {dt: dt, e: E}, drop: [seed, E], write: {F: f}, op: ${f64Op}}`,
    );
    expect(apply(T, R).records).toEqual([]);
    expect(names(apply(T, R).result).sort()).toEqual(["F", "H", "dt"]);
    // And in a flow: the same fold.
    const F = (stage: string) => flowOf({ accepts: y(FLOW_ROW), stages: [y(stage)] });
    expect(fold(F("{take: {v: seed}, write: {s: v}}").stages, R)).toEqual(
      fold(F("{select: {v: seed}, drop: [seed], write: {s: v}}").stages, R),
    );
  });

  test("marks pass through on both sides", () => {
    const T = same("{take: {n?: note?}}", "{select: {n?: note?}, drop: [note?]}", M);
    expect(apply(T, M).records).toEqual([]);
    same("{take: {n: note}}", "{select: {n: note}, drop: [note]}", M);
    expect(cases(apply(tx("{take: {n: note}}"), M))).toEqual(["unmarked:n", "unmarked:note", "unmarked:note"]);
    same("{take: {t?: meta?.tag?}}", "{select: {t?: meta?.tag?}, drop: [meta?.tag?]}", M);
  });

  test("op paths work as in select, in either spelling", () => {
    same("{take: {x.a: seed, x.b?: note?}}", "{select: {x.a: seed, x.b?: note?}, drop: [seed, note?]}", M);
    same("{take: {x: {a: seed, b?: note?}}}", "{select: {x.a: seed, x.b?: note?}, drop: [seed, note?]}", M);
    expect(refused("{take: {x?: {a: seed}}}")).toEqual(["take.x?"]);
    expect(refused("{take: {x.y?.a: seed}}")).toEqual(["take.x.y?.a"]);
  });

  test("a path several op names read is dropped once; an explicit drop of it is the same drop", () => {
    same("{take: {a: seed, b: seed}}", "{select: {a: seed, b: seed}, drop: [seed]}");
    same("{take: {v: seed}, drop: [seed, dt]}", "{select: {v: seed}, drop: [seed, dt]}");
    same("{select: {w: seed}, take: {v: seed}}", "{select: {w: seed, v: seed}, drop: [seed]}");
    // One path, two marks: refused at the take entry, as drop: [a, a?] is.
    expect(refused("{take: {a: note, b: note?}}")).toEqual(["take.b"]);
    expect(refused("{take: {n?: note?}, drop: [note]}")).toEqual(["take.n?"]);
    expect(refused("{drop: [note, note?]}")).toEqual(["drop[1]"]);
  });

  test("an op name in both select and take is a duplicate, refused at the take entry", () => {
    expect(refused("{select: {v: seed}, take: {v: dt}}")).toEqual(["take.v"]);
    expect(refused("{select: {v?: seed}, take: {v: dt}}")).toEqual(["take.v"]);
    expect(refused("{select: {x.a: seed}, take: {x: {a: dt}}}")).toEqual(["take.x.a"]);
    expect(refused("{take: {v: seed, v?: dt}}")).toEqual(["take.v?"]);
  });

  test("take is an open transaction's field: refused beside project, and carry is refused beside it", () => {
    expect(refused("{project: {a: seed}, take: {v: seed}}")).toEqual(["take"]);
    expect(refused("{take: {v: seed}, carry: true}")).toEqual(["carry"]);
    expect(refused("{take: [seed]}")).toEqual(["take"]);
  });

  test("take and update of the same path conflict, as select, drop and update do: the lens is select and update", () => {
    const op = `{accepts: {columns: {x: {type: {sig: u64}}}}, yields: {columns: {x: {type: {sig: u64}}}}}`;
    const T = same(
      `{take: {x: seed}, update: {seed: x}, op: ${op}}`,
      `{select: {x: seed}, drop: [seed], update: {seed: x}, op: ${op}}`,
    );
    expect(cases(apply(T, R))).toEqual(["target_conflict:seed"]);
    expect(apply(tx(`{select: {x: seed}, update: {seed: x}, op: ${op}}`), R).records).toEqual([]);
  });
});

describe("marks on the put side", () => {
  const R = rc(MARKS_ROW);
  const at = (doc: string) => cases(apply(tx(doc), R));
  const yields = (cols: string) => `{yields: {columns: ${cols}}}`;
  const maybeY = yields("{y: {occurs: maybe, type: {sig: string}}}");
  const alwaysY = yields("{y: {type: {sig: string}}}");

  test("a source is marked by op.yields, a target by T(R): a Maybe output makes a Maybe column", () => {
    // The honest text of an update from a Maybe output; where y is absent, note is too.
    expect(at(`{update: {note?: y?}, op: ${maybeY}}`)).toEqual([]);
    expect(col(apply(tx(`{update: {note?: y?}, op: ${maybeY}}`), R).result, "note").occurs).toBe("maybe");
    expect(at(`{update: {seed: y}, op: ${maybeY}}`)).toEqual(["unmarked:seed", "unmarked:y"]);
    expect(at(`{update: {seed?: y}, op: ${maybeY}}`)).toEqual(["unmarked:y"]);
    expect(at(`{update: {seed: y?}, op: ${maybeY}}`)).toEqual(["unmarked:seed"]);
    expect(at(`{write: {mask?: y?}, op: ${maybeY}}`)).toEqual([]);
    expect(at(`{write: {mask: y}, op: ${maybeY}}`)).toEqual(["unmarked:mask", "unmarked:y"]);
    const r = apply(tx(`{write: {mask: y?}, op: ${maybeY}}`), R).records[0];
    expect([r?.message, r?.fix]).toEqual([
      "write mask ← y?: y may be absent, so mask may be absent in the result, and isn't marked",
      "write mask?",
    ]);
  });

  test("an Always output makes an Always column: an update of a Maybe column needs no mark", () => {
    expect(at(`{update: {note: y}, op: ${alwaysY}}`)).toEqual([]);
    expect(col(apply(tx(`{update: {note: y}, op: ${alwaysY}}`), R).result, "note").occurs).toBe("always");
    // Tolerated on an Always link, on either side.
    expect(at(`{update: {note?: y?, cfg?.k?: y}, op: ${alwaysY}}`)).toEqual([]);
  });

  test("an op path through a Maybe namespace of op.yields needs each link's mark", () => {
    const op = yields("{out: {occurs: maybe, type: {row: {columns: {y: {type: {sig: f64}}}}}}}");
    expect(at(`{update: {seed?: out?.y}, op: ${op}}`)).toEqual([]);
    expect(at(`{write: {w?: out?.y}, op: ${op}}`)).toEqual([]);
    expect(at(`{write: {w?: out.y}, op: ${op}}`)).toEqual(["unmarked:out.y"]);
    expect(at(`{write: {w: out?.y}, op: ${op}}`)).toEqual(["unmarked:w"]);
  });

  test("the identity's outputs are marked by the row select builds", () => {
    expect(at("{select: {v?: note?}, update: {note?: v?}}")).toEqual([]);
    expect(at("{select: {v?: note?}, update: {note: v}}")).toEqual(["unmarked:note", "unmarked:v"]);
    expect(at("{select: {p.s: seed, p.n?: note?}, write: {q: p}}")).toEqual([]);
    expect(at("{select: {p.s: seed, p.n?: note?}, write: {q?: p.n}}")).toEqual(["unmarked:p.n"]);
  });
});

describe("no rank 0, for now: burn has no rank-0 tensor", () => {
  const at = (meta: string) => errorPaths(readRowContract, y(`{columns: {x: {type: {sig: ${meta}}}}}`));

  test("a tensor or tensor_data sig of rank 0 is refused, written as rank or as shape", () => {
    for (const v of ["tensor", "tensor_data"]) {
      expect(at(`{${v}: {dkind: float, dtype: f32, rank: 0}}`)).toEqual([`columns.x.type.sig.${v}.rank`]);
      expect(at(`{${v}: {dkind: float, dtype: f32, shape: []}}`)).toEqual([`columns.x.type.sig.${v}.shape`]);
      expect(at(`{${v}: {dkind: float, dtype: f32, rank: 1}}`)).toEqual([]);
      expect(at(`{${v}: {dkind: float, dtype: f32, shape: [_]}}`)).toEqual([]);
    }
  });
});

describe("readers follow the book's defaults", () => {
  test("finite: false is the default, so `{f64: {finite: false}}` and `f64` are one sig", () => {
    expect(rowContractDoc(rc("{columns: {x: {type: {sig: {f64: {finite: false}}}}}}"))).toEqual(
      rowContractDoc(rc("{columns: {x: {type: {sig: f64}}}}")),
    );
  });

  test("dtype is one of fdl's closed list, and dkind is its kind", () => {
    const at = (meta: string) => errorPaths(readRowContract, y(`{columns: {x: {type: {sig: {tensor: ${meta}}}}}}`));
    for (const dtype of DTYPES) {
      expect(at(`{dkind: ${DTYPE_KINDS[dtype]}, dtype: ${dtype}, rank: 1}`)).toEqual([]);
    }
    expect(DTYPES).toEqual([
      "f64",
      "f32",
      "flex32",
      "f16",
      "bf16",
      "i64",
      "i32",
      "i16",
      "i8",
      "u64",
      "u32",
      "u16",
      "u8",
      "bool",
    ]);
    // An unknown dtype, a quantized one, or one in another spelling, is refused where it is written.
    for (const dtype of ["c64", "f23", "q8", "qfloat", "F32", "float32"]) {
      expect(at(`{dkind: float, dtype: ${dtype}, rank: 1}`)).toEqual(["columns.x.type.sig.tensor.dtype"]);
    }
    for (const dkind of ["complex", "uint", "Float"]) {
      expect(at(`{dkind: ${dkind}, dtype: u8, rank: 1}`)).toEqual(["columns.x.type.sig.tensor.dkind"]);
    }
    expect(at("{dkind: int, dtype: f32, rank: 1}")).toEqual(["columns.x.type.sig.tensor.dkind"]);
    expect(errorPaths(readRow, y("{t: {tensor_data: {dkind: float, dtype: q8, shape: [1], value: [1]}}}"))).toEqual([
      "t.tensor_data.dtype",
    ]);
  });

  test("every name is an ASCII identifier", () => {
    const at = (name: string) => errorPaths(readRowContract, y(`{columns: {'${name}': {type: {sig: unit}}}}`));
    for (const name of ["a", "_", "_a1", "Image", "run_id"]) expect(at(name)).toEqual([]);
    for (const name of ["a b", "$ref", "$env", "1a", "a-b", "é", "x:y"]) {
      expect(at(name)).toEqual([`columns.${name}`]);
    }
    expect(errorPaths(readRow, y("{'a-b': {u64: 1}}"))).toEqual(["a-b"]);
    expect(errorPaths(readTransaction, y("{drop: [a.b-c]}"))).toEqual(["drop[0]"]);
  });
});

describe("the value form reads only rows the data model allows", () => {
  const paths = (text: string) => errorPaths(readRow, y(text));

  test("a scalar's value is of its kind", () => {
    expect(paths("{g: {f64: 1.5}, n: {u64: 3}, i: {i64: -2}, b: {bool: true}, s: {string: x}}")).toEqual([]);
    expect(paths("{g: {f64: .nan}, h: {f64: -.inf}, v: {value_node: {a: [1, x]}}}")).toEqual([]);
    expect(paths("{g: {f64: abc}}")).toEqual(["g.f64"]);
    expect(paths("{n: {u64: -1}}")).toEqual(["n.u64"]);
    expect(paths("{n: {u64: 1.5}}")).toEqual(["n.u64"]);
    expect(paths("{i: {i64: x}}")).toEqual(["i.i64"]);
    expect(paths("{b: {bool: 1}}")).toEqual(["b.bool"]);
    expect(paths("{s: {string: 7}}")).toEqual(["s.string"]);
  });

  test("a bare tag gives no value, and is read as before", () => {
    expect(paths("{g: f64, s: string}")).toEqual([]);
  });

  test("a tensor's value has its shape, with elements of its dkind", () => {
    const dtype: Record<string, string> = { float: "f32", int: "i64", bool: "bool" };
    const t = (dkind: string, shape: string, value: string) =>
      paths(`{x: {tensor_data: {dkind: ${dkind}, dtype: ${dtype[dkind]}, shape: ${shape}, value: ${value}}}}`);
    expect(t("float", "[1]", "[0.1]")).toEqual([]);
    expect(t("float", "[2, 2]", "[[1, 2], [3, .inf]]")).toEqual([]);
    expect(t("int", "[3]", "[1, 2, 3]")).toEqual([]);
    expect(t("bool", "[2]", "[true, false]")).toEqual([]);
    expect(t("float", "[2, 2]", "[[1, 2], [3]]")).toEqual(["x.tensor_data.value"]);
    expect(t("float", "[2]", "[[1], [2]]")).toEqual(["x.tensor_data.value"]);
    expect(t("float", "[1]", "1")).toEqual(["x.tensor_data.value"]);
    expect(t("int", "[2]", "[1, 2.5]")).toEqual(["x.tensor_data.value"]);
    expect(t("bool", "[1]", "[1]")).toEqual(["x.tensor_data.value"]);
  });

  test("a row holds no rank-0 tensor or tensor_data, for now: burn has no rank-0 tensor", () => {
    expect(paths("{x: {tensor: {dkind: float, dtype: f32, shape: []}}}")).toEqual(["x.tensor.shape"]);
    expect(paths("{x: {tensor: {dkind: float, dtype: f32}}}")).toEqual(["x.tensor.shape"]);
    expect(paths("{x: {tensor_data: {dkind: float, dtype: f32, shape: [], value: 0.1}}}")).toEqual([
      "x.tensor_data.shape",
    ]);
    expect(paths("{x: {tensor_data: {dkind: float, dtype: f32}}}")).toEqual(["x.tensor_data.shape"]);
    expect(paths("{x: {tensor_data: {dkind: float, dtype: f32, shape: [1], value: [0.1]}}}")).toEqual([]);
    expect(paths("{x: {row: {y: {tensor_data: {dkind: float, dtype: f32, shape: []}}}}}")).toEqual([
      "x.row.y.tensor_data.shape",
    ]);
  });
});
