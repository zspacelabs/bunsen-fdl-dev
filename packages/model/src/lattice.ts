/**
 * Comparing contracts: fit (`R₁ ≤ R₂`), meet (`∧`), join (`∨`), the exit of a
 * flow, exact contracts of descriptions, and restriction.
 */
import { isScalarKind, scalarSig } from "./read.js";
import { lenText, limitsOf, sigText } from "./text.js";
import type {
  AxisSize,
  CheckRef,
  Column,
  FitProblem,
  Limits,
  ListType,
  Row,
  RowContract,
  RowProcessContract,
  ScalarSig,
  Sig,
  TensorSig,
  Value,
  ValueType,
} from "./types.js";
import { valueNodeKey } from "./values.js";

// ── fit ──────────────────────────────────────────────────────────────────────

/** `a₁ ≤ a₂`: the consumer's axis is `_`, or both are the same size. */
export function axisFits(a: AxisSize, b: AxisSize): boolean {
  return b === "_" || a === b;
}

/** `a₁ ∧ a₂`: `_` gives way to a size; two sizes meet only when equal. */
export function axisMeet(a: AxisSize, b: AxisSize): AxisSize | null {
  if (a === "_") return b;
  if (b === "_" || a === b) return a;
  return null;
}

/** `a₁ ∨ a₂`: the size when both are the same, else `_`. */
export function axisJoin(a: AxisSize, b: AxisSize): AxisSize {
  return a === b ? a : "_";
}

/**
 * The first axis at which tensor sig `a` doesn't fit `b` (dkind, dtype and
 * rank equal), as text for a message, or null if every axis fits.
 */
export function axisMisfit(a: TensorSig, b: TensorSig): string | null {
  for (let i = 0; i < a.shape.length; i++) {
    const x = a.shape[i] as AxisSize;
    const y = b.shape[i] as AxisSize;
    if (!axisFits(x, y)) return `axis ${i} is ${x === "_" ? "any size" : x}, where ${y} is wanted`;
  }
  return null;
}

/** dkind, dtype and rank: the exact part of a tensor sig. */
function tensorKindsEqual(a: TensorSig, b: TensorSig): boolean {
  return a.dkind === b.dkind && a.dtype === b.dtype && a.shape.length === b.shape.length;
}

/**
 * Sig fit: kind, ext type name, and a tensor's dkind, dtype and rank are
 * exact; a tensor's axis sizes and a scalar's limits fit by inclusion (the
 * provider's within the consumer's).
 */
export function sigFits(a: Sig, b: Sig): boolean {
  if (a.variant !== b.variant) return false;
  if (a.variant === "unit") return true;
  if (a.variant === "ext") return a.type_name === (b as typeof a).type_name;
  if (a.variant === "tensor" || a.variant === "tensor_data") {
    const t = b as typeof a;
    return tensorKindsEqual(a, t) && a.shape.every((x, i) => axisFits(x, t.shape[i] as AxisSize));
  }
  const x = limitsOf(a as ScalarSig);
  const y = limitsOf(b as ScalarSig);
  const within = (lo: "min" | "min_len", hi: "max" | "max_len") => {
    const ylo = y[lo];
    const yhi = y[hi];
    const xlo = x[lo];
    const xhi = x[hi];
    return (
      (ylo === undefined || (xlo !== undefined && xlo >= ylo)) &&
      (yhi === undefined || (xhi !== undefined && xhi <= yhi))
    );
  };
  return within("min", "max") && within("min_len", "max_len") && (!y.finite || x.finite === true);
}

/** The names fit problems use for the two sides. */
export type FitNames = readonly [string, string];

/**
 * `R₁ ≤ R₂`: every row of R₁ is a row of R₂. Returns the reasons it doesn't
 * hold; empty means it does.
 */
export function fits(
  R1: RowContract,
  R2: RowContract,
  path = "",
  out: FitProblem[] = [],
  names: FitNames = ["R₁", "R₂"],
): FitProblem[] {
  const [A, B] = names;
  const open1 = R1.undeclared === "allow";
  const open2 = R2.undeclared === "allow";
  for (const [name, c2] of R2.columns) {
    const p = path ? `${path}.${name}` : name;
    const c1 = R1.columns.get(name);
    if (!c1) {
      if (c2.occurs === "always") out.push({ path: p, message: `required by ${B}, not declared by ${A}` });
      else if (open1) {
        out.push({
          path: p,
          message: `optional in ${B}, but ${A} allows undeclared columns and doesn't declare it: it could hold anything (no probing)`,
        });
      }
      continue;
    }
    columnFits(c1, c2, p, out, names);
  }
  for (const name of R1.columns.keys()) {
    if (!R2.columns.has(name) && !open2) {
      out.push({
        path: path ? `${path}.${name}` : name,
        message: `declared by ${A}, and ${B} denies undeclared columns`,
      });
    }
  }
  if (open1 && !open2)
    out.push({ path: path || "(root)", message: `${A} allows undeclared columns, ${B} denies them` });
  return out;
}

/**
 * `C₁ ≤ C₂` for one column at path `p`: a Maybe column doesn't fit an Always
 * one, and the type must fit. Pushes the reasons it doesn't hold onto `out`;
 * none means it does.
 */
export function columnFits(
  c1: Column,
  c2: Column,
  p: string,
  out: FitProblem[] = [],
  names: FitNames = ["R₁", "R₂"],
): FitProblem[] {
  if (c2.occurs === "always" && c1.occurs !== "always") {
    out.push({ path: p, message: `required by ${names[1]}, only optional in ${names[0]}` });
  }
  return typeFits(c1.type, c2.type, p, out, names);
}

/** `τ₁ ≤ τ₂`, pushing the reasons it doesn't hold onto `out`. */
export function typeFits(
  t1: ValueType,
  t2: ValueType,
  p: string,
  out: FitProblem[],
  names: FitNames = ["R₁", "R₂"],
): FitProblem[] {
  if (t1.kind === "row" && t2.kind === "row") return fits(t1.row, t2.row, p, out, names);
  if (t1.kind === "list" && t2.kind === "list") {
    const within =
      (t2.min_len === undefined || (t1.min_len !== undefined && t1.min_len >= t2.min_len)) &&
      (t2.max_len === undefined || (t1.max_len !== undefined && t1.max_len <= t2.max_len));
    if (!within) out.push({ path: p, message: `length${lenText(t1)} doesn't lie within${lenText(t2) || " any"}` });
    return typeFits(t1.of, t2.of, `${p}[]`, out, names);
  }
  if (t1.kind === "leaf" && t2.kind === "leaf") {
    if (!sigFits(t1.sig, t2.sig)) {
      const a = t1.sig;
      const b = t2.sig;
      const axis =
        (a.variant === "tensor" || a.variant === "tensor_data") &&
        a.variant === b.variant &&
        tensorKindsEqual(a, b as TensorSig)
          ? axisMisfit(a, b as TensorSig)
          : null;
      out.push({
        path: p,
        message: axis
          ? `sig ${sigText(a)} doesn't fit ${sigText(b)}: ${axis}`
          : `sig ${sigText(a)} doesn't fit ${sigText(b)} (kinds, dkind, dtype and rank are exact; axis sizes and limits fit by inclusion)`,
      });
    }
    return out;
  }
  const kind = (t: ValueType) => (t.kind === "row" ? "a row" : t.kind === "list" ? "a list" : "a leaf");
  out.push({ path: p, message: `${kind(t1)} where ${names[1]} has ${kind(t2)}` });
  return out;
}

/** `P ≤ op`: a process fits an op when `op.accepts ≤ P.accepts` and `P.yields ≤ op.yields`. */
export function processFits(P: RowProcessContract, op: RowProcessContract): FitProblem[] {
  return [
    ...fits(op.accepts, P.accepts, "", [], ["op.accepts", "accepts"]),
    ...fits(P.yields, op.yields, "", [], ["yields", "op.yields"]),
  ];
}

/** R kept to the paths Y declares, into namespaces Y declares closed. */
function keep(R: RowContract, Y: RowContract): RowContract {
  const cols = new Map<string, Column>();
  for (const [name, c] of R.columns) {
    const y = Y.columns.get(name);
    if (!y) continue;
    if (c.type.kind === "row" && y.type.kind === "row" && y.type.row.undeclared === "deny") {
      cols.set(name, { occurs: c.occurs, type: { kind: "row", row: keep(c.type.row, y.type.row) } });
    } else cols.set(name, c);
  }
  return { undeclared: R.undeclared, columns: cols };
}

/**
 * `exit(R)`: a flow's implicit final select, R kept to the paths `yields`
 * (Y) declares. A namespace Y declares closed is kept to Y's columns; one Y
 * declares open is kept whole, with everything R declares in it.
 */
export function exit(R: RowContract, Y: RowContract): RowContract {
  return { undeclared: "deny", columns: keep(R, Y).columns };
}

/**
 * `exit(R) ≤ Y`: a flow's implicit final select keeps its last row state R
 * to the paths `yields` declares, and that must fit `yields`. Returns the
 * reasons it doesn't; empty means it does.
 */
export function exitFits(R: RowContract, Y: RowContract): FitProblem[] {
  return fits(exit(R, Y), Y, "", [], ["exit(Rₙ)", "yields"]);
}

/** `R₁ ≤ R₂` and `R₂ ≤ R₁`. */
export function rowsEqual(a: RowContract, b: RowContract): boolean {
  return fits(a, b).length === 0 && fits(b, a).length === 0;
}

// ── meet ─────────────────────────────────────────────────────────────────────

/** `s₁ ∧ s₂`: the weakest sig fitting both, or null. */
export function sigMeet(a: Sig, b: Sig): Sig | null {
  if (a.variant !== b.variant) return null;
  if (a.variant === "tensor" || a.variant === "tensor_data") {
    const t = b as typeof a;
    if (!tensorKindsEqual(a, t)) return null;
    const shape: AxisSize[] = [];
    for (let i = 0; i < a.shape.length; i++) {
      const m = axisMeet(a.shape[i] as AxisSize, t.shape[i] as AxisSize);
      if (m === null) return null;
      shape.push(m);
    }
    return { ...a, shape };
  }
  if (!isScalarKind(a.variant)) return sigFits(a, b) && sigFits(b, a) ? a : null;
  const x = limitsOf(a as ScalarSig);
  const y = limitsOf(b as ScalarSig);
  const s: { -readonly [K in keyof Limits]?: Limits[K] } = {};
  const pick = (k: "min" | "max" | "min_len" | "max_len", f: (...xs: number[]) => number) => {
    const xs = [x[k], y[k]].filter((n): n is number => n !== undefined);
    if (xs.length) s[k] = f(...xs);
  };
  pick("min", Math.max);
  pick("max", Math.min);
  pick("min_len", Math.max);
  pick("max_len", Math.min);
  if (x.finite || y.finite) s.finite = true;
  if (s.min !== undefined && s.max !== undefined && s.min > s.max) return null;
  if (s.min_len !== undefined && s.max_len !== undefined && s.min_len > s.max_len) return null;
  return scalarSig(a.variant, s);
}

/** Two CheckRefs are equal when their names and configs are equal: configs by ValueNode equality. */
const checkKey = (k: CheckRef) => JSON.stringify([k.check, valueNodeKey(k.config)]);

/** `cs₁`, then each check of `cs₂` not in `cs₁`. */
function checksUnion(a: readonly CheckRef[], b: readonly CheckRef[]): CheckRef[] {
  const seen = new Set(a.map(checkKey));
  return [...a, ...b.filter((k) => !seen.has(checkKey(k)))];
}

/** The checks in both. */
function checksCommon(a: readonly CheckRef[], b: readonly CheckRef[]): CheckRef[] {
  const theirs = new Set(b.map(checkKey));
  return a.filter((k) => theirs.has(checkKey(k)));
}

function listLen(min_len: number | undefined, max_len: number | undefined): Pick<ListType, "min_len" | "max_len"> {
  return { ...(min_len === undefined ? {} : { min_len }), ...(max_len === undefined ? {} : { max_len }) };
}

/** `τ₁ ∧ τ₂`, or null. */
export function typeMeet(t1: ValueType, t2: ValueType): ValueType | null {
  if (t1.kind === "row" || t2.kind === "row") {
    return t1.kind === "row" && t2.kind === "row" && rowsEqual(t1.row, t2.row) ? t1 : null;
  }
  if (t1.kind === "list" || t2.kind === "list") {
    if (t1.kind !== "list" || t2.kind !== "list") return null;
    const of = typeMeet(t1.of, t2.of);
    if (!of) return null;
    const lo = [t1.min_len, t2.min_len].filter((n): n is number => n !== undefined);
    const hi = [t1.max_len, t2.max_len].filter((n): n is number => n !== undefined);
    const min_len = lo.length ? Math.max(...lo) : undefined;
    const max_len = hi.length ? Math.min(...hi) : undefined;
    if (min_len !== undefined && max_len !== undefined && min_len > max_len) return null;
    return { kind: "list", of, ...listLen(min_len, max_len), checks: checksUnion(t1.checks, t2.checks) };
  }
  const sig = sigMeet(t1.sig, t2.sig);
  return sig ? { kind: "leaf", sig, checks: checksUnion(t1.checks, t2.checks) } : null;
}

/** `C₁ ∧ C₂`: the weakest column fitting both, or null. */
export function columnMeet(c1: Column, c2: Column): Column | null {
  const type = typeMeet(c1.type, c2.type);
  return type ? { occurs: c1.occurs === "always" || c2.occurs === "always" ? "always" : "maybe", type } : null;
}

// ── join ─────────────────────────────────────────────────────────────────────

/** `s₁ ∨ s₂`: the least sig both fit, or null. */
export function sigJoin(a: Sig, b: Sig): Sig | null {
  if (a.variant !== b.variant) return null;
  if (a.variant === "tensor" || a.variant === "tensor_data") {
    const t = b as typeof a;
    if (!tensorKindsEqual(a, t)) return null;
    return { ...a, shape: a.shape.map((x, i) => axisJoin(x, t.shape[i] as AxisSize)) };
  }
  if (!isScalarKind(a.variant)) return sigFits(a, b) && sigFits(b, a) ? a : null;
  const x = limitsOf(a as ScalarSig);
  const y = limitsOf(b as ScalarSig);
  const s: { -readonly [K in keyof Limits]?: Limits[K] } = {};
  const both = (k: "min" | "max" | "min_len" | "max_len", f: (p: number, q: number) => number) => {
    const p = x[k];
    const q = y[k];
    if (p !== undefined && q !== undefined) s[k] = f(p, q);
  };
  both("min", Math.min);
  both("max", Math.max);
  both("min_len", Math.min);
  both("max_len", Math.max);
  if (x.finite && y.finite) s.finite = true;
  return scalarSig(a.variant, s);
}

/**
 * `R₁ ∨ R₂`: closed when both are, otherwise open. The columns both declare,
 * joined; and a column only one side declares, as Maybe, when the other side
 * is closed (its rows never hold it). When the other side is open, its rows
 * may hold that name with any value, so the join can't declare it.
 */
export function rowJoin(a: RowContract, b: RowContract): RowContract | null {
  const closedA = a.undeclared === "deny";
  const closedB = b.undeclared === "deny";
  const cols = new Map<string, Column>();
  for (const [c, x] of a.columns) {
    const y = b.columns.get(c);
    if (y) {
      const j = columnJoin(x, y);
      if (!j) return null;
      cols.set(c, j);
    } else if (closedB) cols.set(c, { occurs: "maybe", type: x.type });
  }
  if (closedA) {
    for (const [c, y] of b.columns) if (!a.columns.has(c)) cols.set(c, { occurs: "maybe", type: y.type });
  }
  return { undeclared: closedA && closedB ? "deny" : "allow", columns: cols };
}

/** `τ₁ ∨ τ₂`, or null. */
export function typeJoin(t1: ValueType, t2: ValueType): ValueType | null {
  if (t1.kind === "row" || t2.kind === "row") {
    if (t1.kind !== "row" || t2.kind !== "row") return null;
    const R = rowJoin(t1.row, t2.row);
    return R ? { kind: "row", row: R } : null;
  }
  if (t1.kind === "list" || t2.kind === "list") {
    if (t1.kind !== "list" || t2.kind !== "list") return null;
    const of = typeJoin(t1.of, t2.of);
    if (!of) return null;
    const min_len = t1.min_len !== undefined && t2.min_len !== undefined ? Math.min(t1.min_len, t2.min_len) : undefined;
    const max_len = t1.max_len !== undefined && t2.max_len !== undefined ? Math.max(t1.max_len, t2.max_len) : undefined;
    return { kind: "list", of, ...listLen(min_len, max_len), checks: checksCommon(t1.checks, t2.checks) };
  }
  const sig = sigJoin(t1.sig, t2.sig);
  return sig ? { kind: "leaf", sig, checks: checksCommon(t1.checks, t2.checks) } : null;
}

/** `C₁ ∨ C₂`: the strongest column both fit, or null. */
export function columnJoin(c1: Column, c2: Column): Column | null {
  const type = typeJoin(c1.type, c2.type);
  return type ? { occurs: c1.occurs === "maybe" || c2.occurs === "maybe" ? "maybe" : "always", type } : null;
}

// ── descriptions ─────────────────────────────────────────────────────────────

/** The sig a value's description gives (limits read the value, so none), or null for a row or a list. */
export function valueSig(v: Value): Sig | null {
  switch (v.variant) {
    case "unit":
      return { variant: "unit" };
    case "ext":
      return { variant: "ext", type_name: v.type_name };
    case "tensor":
    case "tensor_data":
      // Every size pinned: the tightest sig the description gives.
      return { variant: v.variant, dkind: v.dkind, dtype: v.dtype, shape: [...v.shape] };
    case "row":
    case "list":
      return null;
    default:
      return scalarSig(v.variant, {});
  }
}

/**
 * `exact(d)`: the closed contract, every column Always, every sig exact,
 * that a row of description d satisfies. Null if a value has no exact type.
 */
export function exact(row: Row): RowContract | null {
  const cols = new Map<string, Column>();
  for (const [name, v] of row) {
    const type = exactType(v);
    if (!type) return null;
    cols.set(name, { occurs: "always", type });
  }
  return { undeclared: "deny", columns: cols };
}

/**
 * The exact type of one value; a list's element type is the join of its
 * elements' exact types. Null for an empty list, or elements with no join.
 */
export function exactType(v: Value): ValueType | null {
  if (v.variant === "row") {
    const R = exact(v.row);
    return R ? { kind: "row", row: R } : null;
  }
  if (v.variant === "list") {
    const [first, ...rest] = v.items;
    if (!first) return null;
    let of = exactType(first);
    for (const e of rest) {
      if (!of) return null;
      const t = exactType(e);
      of = t && typeJoin(of, t);
    }
    return of ? { kind: "list", of, min_len: v.items.length, max_len: v.items.length, checks: [] } : null;
  }
  return { kind: "leaf", sig: valueSig(v) as Sig, checks: [] };
}

/** `r ↾ R`: row r with only the names R declares (top level). */
export function restrict(row: Row, R: RowContract): Row {
  return new Map([...row].filter(([c]) => R.columns.has(c)));
}
