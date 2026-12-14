// get_T and put_T on row values, and soundness: for every row r of R and
// every op output y of op.yields, put_T(r, y) is a row of T(R), and get_T(r)
// one of op.accepts. Rows are enumerated by which Maybe columns are present.
import {
  apply,
  getT,
  identityOp,
  type OpenTransaction,
  putT,
  type Row,
  type RowContract,
  rowContractDoc,
  satisfies,
  type Value,
  type ValueType,
  valueAt,
} from "@fdl/model";
import { describe, expect, test } from "vitest";
import { contract as rc, row, transaction } from "./support.js";

/** Every row of R, one value per leaf, by which Maybe columns (and namespaces) are present. */
export function rowsOf(R: RowContract): Row[] {
  let rows: Map<string, Value>[] = [new Map()];
  for (const [name, c] of R.columns) {
    const values = valuesOf(c.type);
    const next: Map<string, Value>[] = [];
    for (const r of rows) {
      if (c.occurs === "maybe") next.push(new Map(r));
      for (const v of values) next.push(new Map(r).set(name, v));
    }
    rows = next;
  }
  return rows;
}

function valuesOf(t: ValueType): Value[] {
  if (t.kind === "row") return rowsOf(t.row).map((r) => ({ variant: "row", row: r }));
  if (t.kind === "leaf" && t.sig.variant !== "tensor" && t.sig.variant !== "tensor_data" && t.sig.variant !== "ext") {
    return [{ variant: t.sig.variant }];
  }
  throw new Error("the test contracts hold scalar leaves and namespaces");
}

/** Where put_T or get_T leaves the contract it should satisfy: `r → why`, empty if sound. */
export function unsound(T: OpenTransaction, R: RowContract, TR?: RowContract): string[] {
  const res = apply(T, R);
  expect(res.records).toEqual([]);
  const result = TR ?? (res.result as RowContract);
  const op = T.op ?? identityOp(T, R);
  const out: string[] = [];
  const fails = (r: Row, C: RowContract) => satisfies(r, C).filter((f) => f.outcome === "fail" && f.depth !== "checks");
  for (const r of rowsOf(R)) {
    for (const f of fails(getT(T, r), op.accepts)) out.push(`get_T(${show(r)}): ${f.path}: ${f.message}`);
    for (const y of T.op ? rowsOf(op.yields) : [getT(T, r)]) {
      for (const f of fails(putT(T, r, y), result)) out.push(`put_T(${show(r)}, ${show(y)}): ${f.path}: ${f.message}`);
    }
  }
  return out;
}

function show(r: Row): string {
  return `{${[...r].map(([k, v]) => (v.variant === "row" ? `${k}: ${show(v.row)}` : k)).join(", ")}}`;
}

const R = rc(`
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
`);
const maybeY = "{yields: {columns: {y: {occurs: maybe, type: {sig: string}}}}}";
const alwaysY = "{yields: {columns: {y: {type: {sig: string}}}}}";
const open = (doc: string) => transaction(doc) as OpenTransaction;

describe("get_T and put_T", () => {
  test("get_T builds the op row by op path; put_T releases, then binds each target from y", () => {
    const T = open("{select: {p.s: seed, p.n?: note?}, update: {seed: p.s}}");
    const r = row("{seed: u64}");
    // p is constructed even where note is absent.
    expect(getT(T, r)).toEqual(row("{p: {row: {s: u64}}}"));
    expect(valueAt(row("{meta: {row: {host: string}}}"), "meta.host")).toEqual({ variant: "string" });
    expect(valueAt(row("{seed: u64}"), "meta.host")).toBeUndefined();
    const U = open(`{update: {note?: y?}, op: ${maybeY}}`);
    // Where y is absent, the updated column is absent too.
    expect(putT(U, row("{note: string, seed: u64}"), new Map())).toEqual(row("{seed: u64}"));
    expect(putT(U, row("{seed: u64}"), row("{y: string}"))).toEqual(row("{seed: u64, note: string}"));
  });

  test("GetPut: a lens with no op changes nothing", () => {
    const T = open("{select: {v?: note?, w: seed}, update: {note?: v?, seed: w}}");
    for (const r of rowsOf(R)) expect(putT(T, r, getT(T, r))).toEqual(r);
  });
});

describe("soundness: put_T(r, y) is a row of T(R)", () => {
  test.each([
    ["an update from a Maybe output", `{update: {note?: y?}, op: ${maybeY}}`],
    ["an update of a Maybe column from an Always output", `{update: {note: y}, op: ${alwaysY}}`],
    ["a write from a Maybe output", `{write: {mask?: y?}, op: ${maybeY}}`],
    ["the identity, updating what it read", "{select: {v?: note?}, update: {note?: v?}}"],
    ["a constructed namespace, written whole", "{select: {p.s: seed, p.n?: note?}, write: {q: p}}"],
    ["a drop through a Maybe namespace", "{drop: [meta?.tag?]}"],
    ["a namespace selected whole, moved", "{select: {m?: meta?}, drop: [meta?], write: {n?: m?}}"],
  ])("%s", (_, doc) => {
    expect(unsound(open(doc), R)).toEqual([]);
  });

  // Below namespaces, each Always and closed: an update one level down that
  // changes the column's type, and the identity two levels down.
  const NS = rc(`
columns:
  seed: {type: {sig: u64}}
  cfg:
    type:
      row:
        columns:
          gain: {occurs: maybe, type: {sig: f64}}
          mode: {type: {sig: string}}
          inner: {type: {row: {columns: {k: {occurs: maybe, type: {sig: string}}}}}}
`);
  test.each([
    ["an update below a namespace, from a Maybe output", `{update: {cfg.gain?: y?}, op: ${maybeY}}`],
    [
      "an update below a namespace, of another type",
      "{update: {cfg.mode: z}, op: {yields: {columns: {z: {type: {sig: u64}}}}}}",
    ],
    ["the identity, updating two namespaces down", "{select: {k?: cfg.inner.k?}, update: {cfg.inner.k?: k?}}"],
  ])("%s", (_, doc) => {
    expect(unsound(open(doc), NS)).toEqual([]);
  });

  test("the check finds a result that claims too much", () => {
    const T = open(`{update: {note?: y?}, op: ${maybeY}}`);
    const claimed = rc(`{columns: {note: {type: {sig: string}}, seed: {type: {sig: u64}}, ${META}}}`);
    expect(rowContractDoc(apply(T, R).result as RowContract).columns).toMatchObject({ note: { occurs: "maybe" } });
    expect(unsound(T, R, claimed)).toContain("put_T({seed}, {}): note: required column is missing");
  });
});

const META =
  "meta: {occurs: maybe, type: {row: {columns: {host: {type: {sig: string}}, tag: {occurs: maybe, type: {sig: string}}}}}}";
