/**
 * An Open transaction on row values: `get_T(r)`, the op row select builds
 * from r, and `put_T(r, y)`, the row after the op's output y is put back.
 * The fdl book's RowTransactionContract › Lens Laws; `T[P](r) =
 * put_T(r, P(get_T(r)))`.
 */
import type { OpenTransaction, Row, Value } from "./types.js";

/** `r(p)`: the value at path p of r, or undefined where a link is absent. */
export function valueAt(r: Row, p: string): Value | undefined {
  const s = p.split(".");
  let row = r;
  for (let i = 0; i < s.length; i++) {
    const v = row.get(s[i] as string);
    if (!v || i === s.length - 1) return v;
    if (v.variant !== "row") return undefined;
    row = v.row;
  }
  return undefined;
}

/**
 * r with the value at p bound to v, or released (v undefined). A namespace
 * missing on the way is created empty with `create`; without it, r is
 * returned unchanged.
 */
export function withValue(r: Row, p: string, v: Value | undefined, create: boolean): Row {
  const s = p.split(".");
  const head = s[0] as string;
  const out = new Map(r);
  if (s.length === 1) {
    if (v) out.set(head, v);
    else out.delete(head);
    return out;
  }
  const ns = r.get(head);
  if (ns && ns.variant !== "row") return r;
  if (!ns && !create) return r;
  const inner = ns?.variant === "row" ? ns.row : new Map<string, Value>();
  out.set(head, { variant: "row", row: withValue(inner, s.slice(1).join("."), v, create) });
  return out;
}

/**
 * `get_T(r) = { h ↦ r(select(h)) }`, by op path: each namespace above an op
 * path is built, and an op path whose source r lacks is absent.
 */
export function getT(T: OpenTransaction, r: Row): Row {
  let y: Row = new Map();
  for (const [h, b] of T.select) y = withValue(y, h, valueAt(r, b.source.path), true);
  return y;
}

/**
 * `put_T(r, y)`: r without what T drops and updates, then each target bound
 * to y's value at its source, or left absent where y lacks it. A write's
 * target is undeclared in a closed namespace, so r doesn't hold it. One
 * simultaneous function: the removals read r, every target reads y, and no
 * edit sees another's (targets don't overlap), so there is no order.
 */
export function putT(T: OpenTransaction, r: Row, y: Row): Row {
  let out = r;
  for (const o of [...T.drop.map((d) => d.path), ...T.update.keys()]) {
    out = withValue(out, o, undefined, false);
  }
  for (const [o, b] of [...T.write, ...T.update]) out = withValue(out, o, valueAt(y, b.source.path), false);
  return out;
}
