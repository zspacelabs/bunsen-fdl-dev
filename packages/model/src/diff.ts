/**
 * What changed between two row states, path by path: from Rᵢ₋₁ to Rᵢ across
 * a stage, read with the value ids of both, or between two contracts with
 * no ids (a flow's input before and after an append's edits).
 */
import { fold } from "./flow.js";
import { typeFits } from "./lattice.js";
import { contains } from "./paths.js";
import { type ValueId, valueIds } from "./runs.js";
import { typeText } from "./text.js";
import type { Column, RowContract, Transaction } from "./types.js";

/**
 * How one path changed, its primary kind:
 *
 * - `added`: only in the later state (written, or a namespace made).
 * - `released`: only in the earlier state (dropped, replaced, or moved away).
 * - `renamed`: a value the earlier state held at another path, now here, and
 *   gone from there (a namespace: every leaf moved with it).
 * - `updated`: the same path, holding a new value (or a copy of one still
 *   held elsewhere: `from`).
 * - `type_changed`: the same value, with a different type.
 * - `strengthened`, `weakened`: only its occurs changed, Maybe to Always or
 *   Always to Maybe.
 * - `edited_inside`: a namespace in both, something inside it changed.
 * - `unchanged`: carried as it was.
 */
export type PathChangeKind =
  | "added"
  | "released"
  | "renamed"
  | "updated"
  | "type_changed"
  | "strengthened"
  | "weakened"
  | "edited_inside"
  | "unchanged";

/** One path of either state, and how it changed. */
export interface PathChange {
  readonly path: string;
  /** Its last name. */
  readonly name: string;
  /** How many namespaces it is inside. */
  readonly depth: number;
  readonly kind: PathChangeKind;
  /** A namespace (in whichever state has it). */
  readonly namespace: boolean;
  readonly before: Column | null;
  readonly after: Column | null;
  /** The type as text, in each state; a namespace's is `row, open` or `row, closed`. */
  readonly beforeType: string | null;
  readonly afterType: string | null;
  /** In both, with a different type (a namespace: open or closed). */
  readonly typeChanged: boolean;
  /** In both, with a different occurs. */
  readonly occurs: "strengthened" | "weakened" | null;
  /** `renamed`: where it was. `added` or `updated`: a path that still holds the same value (a copy). */
  readonly from: string | null;
  /** `released`: where its value went, if it is still held. */
  readonly to: string | null;
  /** A leaf's value id in each state, when ids are given. */
  readonly idBefore: ValueId | null;
  readonly idAfter: ValueId | null;
}

/** The value ids of the two states being compared. */
export interface DiffIds {
  readonly before: ReadonlyMap<string, ValueId>;
  readonly after: ReadonlyMap<string, ValueId>;
}

const sameId = (a: ValueId | null | undefined, b: ValueId | null | undefined) =>
  !!a && !!b && a.birth === b.birth && a.name === b.name;

function typesEqual(a: Column, b: Column): boolean {
  return typeFits(a.type, b.type, "", []).length === 0 && typeFits(b.type, a.type, "", []).length === 0;
}

function typeLabel(c: Column): string {
  return c.type.kind === "row" ? `row, ${c.type.row.undeclared === "allow" ? "open" : "closed"}` : typeText(c.type);
}

/** The path, other than `self`, at which `ids` holds `id`, if one does. */
function pathOf(ids: ReadonlyMap<string, ValueId> | undefined, id: ValueId | null, self: string): string | null {
  if (!ids || !id) return null;
  for (const [p, x] of ids) if (p !== self && sameId(x, id)) return p;
  return null;
}

/**
 * The namespace q such that every leaf `p.r` under namespace p came from (or
 * went to) `q.r`, by `link`; null if they don't agree, or p holds no leaf.
 */
function commonNamespace(out: readonly PathChange[], p: string, link: (c: PathChange) => string | null): string | null {
  const under = out.filter((c) => !c.namespace && contains(p, c.path) && c.path !== p);
  let q: string | null = null;
  for (const c of under) {
    const at = link(c);
    const rel = c.path.slice(p.length);
    if (!at?.endsWith(rel)) return null;
    const base = at.slice(0, at.length - rel.length);
    if (base === "" || (q !== null && q !== base)) return null;
    q = base;
  }
  return q;
}

/**
 * `prev → next`, path by path, nested namespaces included: next's paths in
 * its order, each namespace followed by what it holds, then the paths only
 * prev has, where they were. With `ids`, a leaf is also judged by its
 * value: `renamed` and `updated` are told from `unchanged`; without them,
 * only by its column.
 */
export function rowDiff(prev: RowContract, next: RowContract, ids?: DiffIds): PathChange[] {
  const out: PathChange[] = [];
  walk(prev, next, "", 0, ids, out);
  return out;
}

function walk(
  prev: RowContract | null,
  next: RowContract | null,
  prefix: string,
  depth: number,
  ids: DiffIds | undefined,
  out: PathChange[],
): void {
  const names = [...(next?.columns.keys() ?? [])];
  for (const n of prev?.columns.keys() ?? []) if (!names.includes(n)) names.push(n);
  for (const name of names) {
    const path = prefix ? `${prefix}.${name}` : name;
    const before = prev?.columns.get(name) ?? null;
    const after = next?.columns.get(name) ?? null;
    const namespace = (after ?? before)?.type.kind === "row";
    const at = out.length;
    out.push(entry(path, name, depth, before, after, ids));
    if (namespace) {
      const inner = (c: Column | null) => (c?.type.kind === "row" ? c.type.row : null);
      walk(inner(before), inner(after), path, depth + 1, ids, out);
      out[at] = namespaceKind(out[at] as PathChange, out.slice(at + 1));
    }
  }
}

function entry(
  path: string,
  name: string,
  depth: number,
  before: Column | null,
  after: Column | null,
  ids: DiffIds | undefined,
): PathChange {
  const idBefore = ids?.before.get(path) ?? null;
  const idAfter = ids?.after.get(path) ?? null;
  const both = before !== null && after !== null;
  const typeChanged =
    both &&
    (before.type.kind === "row" && after.type.kind === "row"
      ? before.type.row.undeclared !== after.type.row.undeclared
      : !typesEqual(before, after));
  const occurs =
    both && before.occurs !== after.occurs ? (after.occurs === "always" ? "strengthened" : "weakened") : null;
  let kind: PathChangeKind;
  let from: string | null = null;
  let to: string | null = null;
  if (!before) {
    from = pathOf(ids?.before, idAfter, path);
    kind = from !== null && !sameId(ids?.after.get(from), idAfter) ? "renamed" : "added";
  } else if (!after) {
    kind = "released";
    to = pathOf(ids?.after, idBefore, path);
  } else if (ids && (idBefore || idAfter) && !sameId(idBefore, idAfter)) {
    from = pathOf(ids.before, idAfter, path);
    kind = from !== null && !sameId(ids.after.get(from), idAfter) ? "renamed" : "updated";
  } else if (typeChanged) kind = "type_changed";
  else kind = occurs ?? "unchanged";
  return {
    path,
    name,
    depth,
    kind,
    namespace: (after ?? before)?.type.kind === "row",
    before,
    after,
    beforeType: before && typeLabel(before),
    afterType: after && typeLabel(after),
    typeChanged,
    occurs,
    from,
    to,
    idBefore,
    idAfter,
  };
}

/** A namespace's kind, from its own change and what it holds. */
function namespaceKind(c: PathChange, inside: readonly PathChange[]): PathChange {
  const held = inside.filter((x) => contains(c.path, x.path));
  if (c.before && c.after) {
    if (held.some((x) => x.kind !== "unchanged")) return { ...c, kind: "edited_inside" };
    return c;
  }
  if (!c.before) {
    const from = commonNamespace(held, c.path, (x) => (x.kind === "renamed" ? x.from : null));
    return from === null ? c : { ...c, kind: "renamed", from };
  }
  const to = commonNamespace(held, c.path, (x) => x.to);
  return { ...c, to };
}

/** Whether a change is worth showing: anything but `unchanged`. */
export function isChange(c: PathChange): boolean {
  return c.kind !== "unchanged";
}

/** Each stage's diff, `Rᵢ₋₁ → Rᵢ` with `Σᵢ₋₁` and `Σᵢ`, for every stage of `stages` folded from R that applied. */
export function stageDiffs(stages: readonly Transaction[], R: RowContract): PathChange[][] {
  const { states } = fold(stages, R);
  const { sigma } = valueIds(stages, R);
  const out: PathChange[][] = [];
  for (let i = 1; i < states.length; i++) {
    out.push(
      rowDiff(states[i - 1] as RowContract, states[i] as RowContract, {
        before: sigma[i - 1] as ReadonlyMap<string, ValueId>,
        after: sigma[i] as ReadonlyMap<string, ValueId>,
      }),
    );
  }
  return out;
}

/**
 * A flow's input before and after an append's edits: what Extend added and
 * Strengthen narrowed. Both are the entry, so no ids: each column is judged
 * by its contract.
 */
export function inputDiff(before: RowContract, after: RowContract): PathChange[] {
  return rowDiff(before, after);
}
